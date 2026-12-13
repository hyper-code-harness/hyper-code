// Append one process sample to today's file and expire old days. Plain NDJSON,
// one file per day under .runtime/telemetry/process: a week is ~10k lines, so
// reading it back needs no DuckDB and the file name is the retention key.
import { appendFile, mkdir, readdir, rm } from "node:fs/promises";

/**
 * Take a process sample, append it to the day's NDJSON file and prune expired days.
 *
 * Called once a minute by the process timer; safe to call by hand. Also
 * signals live topic `telemetry-process` so open process pages redraw.
 *
 * @param opts.days Days of process history to keep; defaults to config processRetentionDays. @minimum 1
 */
export default async function (ctx: Context, _session: Session | null, opts?: {
    /** Days of process history to keep; defaults to config processRetentionDays. @minimum 1 */
    days?: number;
}): Promise<{ file: string; sample: types.telemetry.ProcessPoint; pruned: string[] }> {
    const config = ctx.fns.procs.config.resolve({ module: "telemetry" }) as ConfigOf<typeof import("./$config").default>;
    const dir = await ctx.fns.telemetry.processDir({});
    await mkdir(dir, { recursive: true });

    const sample = await ctx.fns.telemetry.processSample({ heapStats: config.processHeapStats !== false });
    const day = sample.ts.slice(0, 10);
    const file = `${dir}/${day}.ndjson`;
    await appendFile(file, JSON.stringify(sample) + "\n");

    const days = Math.max(1, Number(opts?.days ?? config.processRetentionDays ?? 8));
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    const pruned: string[] = [];
    for (const name of await readdir(dir).catch(() => [] as string[])) {
        if (!/^\d{4}-\d{2}-\d{2}\.ndjson$/.test(name) || name.slice(0, 10) >= cutoff) continue;
        await rm(`${dir}/${name}`, { force: true }).catch(() => undefined);
        pruned.push(name);
    }

    // Per-process top lists only when enabled and no collector Worker runs
    // (the worker records them itself, off the main thread).
    const collectorRunning = !!(globalThis as any)[Symbol.for("hyper.telemetry.collector")];
    if (config.processTopEnabled === true && !collectorRunning) {
        await ctx.fns.telemetry.procRecord({}).catch((error: any) =>
            ctx.fns.procs.log.warn({ event: "telemetry.procs.failed", msg: String(error?.message ?? error) }));
    }

    ctx.fns.procs.events.refresh({ topic: "telemetry-process", reason: "sample" });
    // Alerts run on the sample just written; a failure there never loses the sample.
    await ctx.fns.telemetry.alertsCheck({}).catch((error: any) =>
        ctx.fns.procs.log.warn({ event: "telemetry.alerts.failed", msg: String(error?.message ?? error) }));
    return { file, sample, pruned };
}
