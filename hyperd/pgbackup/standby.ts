// Standby report: how far a warm standby (restore_command = wal-fetch) is behind the archive.
// Reads the standby over its local socket (psql, PGHOST/PGPORT/PGUSER), compares the replayed WAL segment with the
// newest segment in the repo, and writes standby/<name>.json (plain JSON, no secrets) for the status widget.
import { isSegment } from "./wal.ts";
import { lsnToWal } from "./backup.ts";
import type { Store } from "./store.ts";

export interface StandbyReport {
    name: string; at: string; up: boolean; inRecovery?: boolean;
    replayLsn?: string; replayWal?: string; replayedAt?: string | null;    // commit time of the last replayed transaction
    archiveWal?: string | null; behindSegments?: number;                   // newest segment in the repo, how many not replayed yet
    error?: string;
}

async function psql(bin: string, sql: string): Promise<string> {
    const p = Bun.spawn([bin ? `${bin}/psql` : "psql", "-XAtq", "-d", process.env.PGDATABASE ?? "postgres", "-c", sql], { stdout: "pipe", stderr: "pipe", timeout: 30_000, env: { ...process.env } });   // explicit: values loaded from --env after start are not inherited otherwise
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    if (code !== 0) throw new Error(`psql exited ${code}: ${err.trim().slice(-300)}`);
    return out.trim();
}

const segNo = (w: string) => BigInt(`0x${w.slice(8, 16)}`) * 256n + BigInt(`0x${w.slice(16, 24)}`);   // 16 MB segments

export async function standbyReport(o: { store: Store; bin: string; name: string }): Promise<StandbyReport> {
    const at = new Date().toISOString();
    const wal = (await o.store.list("wal/")).map(k => k.slice(4, 28)).filter(isSegment);
    const archiveWal = wal.at(-1) ?? null;
    try {
        // pg_walfile_name() is not allowed during recovery: compute the segment from the LSN and the checkpoint timeline
        const [rec, lsn, tli, ts] = (await psql(o.bin, "select pg_is_in_recovery(), coalesce(pg_last_wal_replay_lsn(), pg_current_wal_lsn()) - 1, (select timeline_id from pg_control_checkpoint()), coalesce(pg_last_xact_replay_timestamp()::text, '')")).split("|");
        const walName = lsnToWal(lsn!, Number(tli));
        const r: StandbyReport = { name: o.name, at, up: true, inRecovery: rec === "t", replayLsn: lsn, replayWal: walName, replayedAt: ts ? new Date(ts.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00")).toISOString() : null, archiveWal };
        if (archiveWal && walName && isSegment(walName)) r.behindSegments = Math.max(0, Number(segNo(archiveWal) - segNo(walName)));
        return r;
    } catch (e: any) {
        return { name: o.name, at, up: false, archiveWal, error: String(e?.message ?? e).slice(0, 400) };
    }
}
