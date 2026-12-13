// Per-process top lists, once a minute, next to the process samples. Off by
// default (config processTopEnabled): called from processRecord only when on.
// The previous snapshot lives on a process-wide symbol, so the first call after
// a boot or reload writes nothing — there is no interval to charge yet.
import { appendFile, mkdir, readdir, rm } from "node:fs/promises";

const KEY = Symbol.for("hyper.telemetry.procPrev");

/**
 * Snapshot all processes and GPU clients, write the interval's top-N by CPU, RSS and GPU ms, prune old days.
 *
 * Files are `.runtime/telemetry/process/procs-YYYY-MM-DD.ndjson`, one ProcMinute
 * per line, kept `processRetentionDays`. Returns null when this is the first
 * snapshot (nothing to compare with).
 *
 * @param opts.top Rows per list; defaults to config processTopN. @minimum 1 @maximum 50
 */
export default async function (ctx: Context, _session: Session | null, opts?: {
    /** Rows per list; defaults to config processTopN. @minimum 1 @maximum 50 */
    top?: number;
}): Promise<{ file: string; minute: types.telemetry.ProcMinute } | null> {
    const config = ctx.fns.procs.config.resolve({ module: "telemetry" }) as ConfigOf<typeof import("./$config").default>;
    const cur = await ctx.fns.telemetry.procRead({});
    const g = globalThis as any;
    const prev = g[KEY] as types.telemetry.ProcSnapshot | undefined;
    g[KEY] = cur;
    // a gap longer than 5 minutes is not one interval: start over
    if (!prev || cur.at - prev.at > 300_000 || cur.at <= prev.at) return null;

    const minute = ctx.fns.telemetry.procDelta({ prev, cur, top: opts?.top ?? Number(config.processTopN ?? 10) });
    const dir = ctx.fns.telemetry.processDir({});
    await mkdir(dir, { recursive: true });
    const file = `${dir}/procs-${minute.ts.slice(0, 10)}.ndjson`;
    await appendFile(file, JSON.stringify(minute) + "\n");

    const days = Math.max(1, Number(config.processRetentionDays ?? 8));
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    for (const name of await readdir(dir).catch(() => [] as string[])) {
        const m = name.match(/^procs-(\d{4}-\d{2}-\d{2})\.ndjson$/);
        if (m && m[1]! < cutoff) await rm(`${dir}/${name}`, { force: true }).catch(() => undefined);
    }
    return { file, minute };
}
