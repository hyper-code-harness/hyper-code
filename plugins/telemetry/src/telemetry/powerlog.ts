// Retrospective per-app load from macOS Powerlog (PLCoalitionAgent coalition
// intervals). Read-only, never written, no root needed on this machine. Powerlog
// flushes every 10–20 minutes, so the newest data lags — the lag is returned.
import { Database } from "bun:sqlite";

const DB = "/private/var/db/powerlog/Library/BatteryLife/CurrentPowerlog.PLSQL";

/** "application.com.docker.docker.652300.652333" → "com.docker.docker". */
const appName = (bundle: string | null, launchd: string | null) => {
    const raw = bundle || launchd || "?";
    return raw.replace(/^application\./, "").replace(/(\.\d+)+$/, "").replace(/^.*\//, "").slice(0, 80);
};

/**
 * Read per-application CPU time, GPU time and energy from macOS Powerlog for intervals overlapping [fromMs, toMs).
 *
 * Groups coalitions by app (bundle id, else launchd name, numeric suffixes and
 * paths stripped). Returns available:false off macOS or when the database is
 * unreadable. `coveredFrom/To` is the span of Powerlog intervals actually used
 * (they are 5–20 minutes long, wider than a one-minute selection); `lagSec` is
 * how far the newest Powerlog row is behind now.
 *
 * @param opts.fromMs Interval start, epoch ms.
 * @param opts.toMs Interval end (exclusive), epoch ms.
 * @param opts.top Apps returned. @default 10 @minimum 1 @maximum 50
 */
export default function (_ctx: Context, _session: Session | null, opts: {
    /** Interval start, epoch ms. */
    fromMs: number;
    /** Interval end (exclusive), epoch ms. */
    toMs: number;
    /** Apps returned. @default 10 @minimum 1 @maximum 50 */
    top?: number;
}): { available: false; reason: string } | {
    available: true; lagSec: number; coveredFrom: number | null; coveredTo: number | null;
    apps: Array<{ app: string; cpuSec: number; gpuSec: number; energyJ: number }>;
} {
    if (process.platform !== "darwin") return { available: false, reason: "Powerlog exists only on macOS" };
    const top = Math.max(1, Math.min(Number(opts.top ?? 10), 50));
    let db: Database | null = null;
    try {
        db = new Database(DB, { readonly: true });
        const T = "PLCoalitionAgent_EventInterval_CoalitionInterval";
        const newest = db.query(`SELECT max(timestampEnd) AS e FROM ${T}`).get() as { e: number | null };
        const rows = db.query(`SELECT BundleId AS b, LaunchdName AS l, timestamp AS s, timestampEnd AS e,
                cpu_time AS cpu, gpu_time AS gpu, energy AS energy
            FROM ${T} WHERE timestampEnd > ? AND timestamp < ?`).all(opts.fromMs / 1000, opts.toMs / 1000) as
            Array<{ b: string | null; l: string | null; s: number; e: number; cpu: number | null; gpu: number | null; energy: number | null }>;
        const byApp = new Map<string, { app: string; cpuSec: number; gpuSec: number; energyJ: number }>();
        let lo = Infinity, hi = -Infinity;
        for (const r of rows) {
            lo = Math.min(lo, r.s); hi = Math.max(hi, r.e);
            const app = appName(r.b, r.l);
            const a = byApp.get(app) ?? { app, cpuSec: 0, gpuSec: 0, energyJ: 0 };
            a.cpuSec += Number(r.cpu ?? 0);
            a.gpuSec += Number(r.gpu ?? 0);
            a.energyJ += Number(r.energy ?? 0) / 1e9; // energy is nJ
            byApp.set(app, a);
        }
        const apps = [...byApp.values()]
            .map(a => ({ app: a.app, cpuSec: Math.round(a.cpuSec * 10) / 10, gpuSec: Math.round(a.gpuSec * 10) / 10, energyJ: Math.round(a.energyJ) }))
            .sort((a, b) => b.cpuSec + b.gpuSec - (a.cpuSec + a.gpuSec)).slice(0, top);
        return {
            available: true,
            lagSec: newest.e == null ? 0 : Math.max(0, Math.round(Date.now() / 1000 - newest.e)),
            coveredFrom: rows.length ? Math.round(lo * 1000) : null,
            coveredTo: rows.length ? Math.round(hi * 1000) : null,
            apps,
        };
    } catch (error: any) {
        return { available: false, reason: `Powerlog is unreadable: ${String(error?.code ?? error?.message ?? error).slice(0, 80)}` };
    } finally {
        db?.close();
    }
}
