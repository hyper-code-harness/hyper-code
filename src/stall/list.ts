import { existsSync } from "node:fs";

/**
 * Read stall records from stalls.ndjson, newest last
 *
 * Use to look back at past freezes of the main thread: when, how long, what was running, and where native
 * samples were saved. Reads only the current file (older ones are rotated to stalls.ndjson.1 … .9).
 * @param opts.since Only records at or after this epoch ms.
 * @param opts.limit Most records to return. @default 100 @minimum 1 @maximum 1000
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Only records at or after this epoch ms. */
        since?: number;
        /** Most records to return. @default 100 @minimum 1 @maximum 1000 */
        limit?: number;
    },
): Promise<types.stall.StallRecord[]> {
    const st = (ctx.state as any).stall as types.stall.State | undefined;
    const file = st?.file ?? `${ctx.fns.procs.project.runtimeDir({})}/stalls/stalls.ndjson`;
    if (!existsSync(file)) return [];
    const limit = Math.max(1, Math.min(1000, Math.floor(opts.limit ?? 100)));
    const out: types.stall.StallRecord[] = [];
    for (const line of (await Bun.file(file).text()).split("\n")) {
        if (!line.trim()) continue;
        try {
            const record = JSON.parse(line);
            if (opts.since != null && Number(record.at) < opts.since) continue;
            out.push(record);
        } catch { /* a line cut by a crash mid-write: skip it */ }
    }
    return out.slice(-limit);
}
