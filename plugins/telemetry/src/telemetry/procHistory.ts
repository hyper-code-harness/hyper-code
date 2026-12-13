// Read per-process top lists back for an interval.
import { readdir, readFile } from "node:fs/promises";

/**
 * Read recorded per-process minutes (top CPU, RSS, GPU) whose interval ends inside [fromMs, toMs).
 *
 * Skips torn lines. Returns [] when collection was never enabled.
 *
 * @param opts.fromMs Interval start, epoch ms.
 * @param opts.toMs Interval end (exclusive), epoch ms.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Interval start, epoch ms. */
    fromMs: number;
    /** Interval end (exclusive), epoch ms. */
    toMs: number;
}): Promise<types.telemetry.ProcMinute[]> {
    const dir = ctx.fns.telemetry.processDir({});
    const first = new Date(opts.fromMs).toISOString().slice(0, 10);
    const last = new Date(opts.toMs).toISOString().slice(0, 10);
    const names = (await readdir(dir).catch(() => [] as string[]))
        .filter(n => { const d = n.match(/^procs-(\d{4}-\d{2}-\d{2})\.ndjson$/)?.[1]; return !!d && d >= first && d <= last; })
        .sort();
    const out: types.telemetry.ProcMinute[] = [];
    for (const name of names) {
        for (const line of (await readFile(`${dir}/${name}`, "utf8").catch(() => "")).split("\n")) {
            if (!line) continue;
            try {
                const m = JSON.parse(line) as types.telemetry.ProcMinute;
                const t = Date.parse(m.ts);
                if (t >= opts.fromMs && t < opts.toMs) out.push(m);
            } catch { continue; /* torn line after a crash */ }
        }
    }
    return out.sort((a, b) => a.ts.localeCompare(b.ts));
}
