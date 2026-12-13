// Powerlog through the collector worker: the SQLite read happens off the main thread.

/**
 * Read per-app Powerlog load in the collector Worker, with a timeout, so the main thread never opens the SQLite file.
 *
 * Same answer as telemetry.powerlog; when the worker is not running or does
 * not answer in time, returns `{ available: false, reason }` instead.
 *
 * @param opts.fromMs Interval start, epoch ms.
 * @param opts.toMs Interval end (exclusive), epoch ms.
 * @param opts.top Apps returned. @default 10 @minimum 1 @maximum 50
 * @param opts.timeoutMs Give up after this many ms. @default 2000 @minimum 100 @maximum 10000
 */
export default async function (_ctx: Context, _session: Session | null, opts: {
    /** Interval start, epoch ms. */
    fromMs: number;
    /** Interval end (exclusive), epoch ms. */
    toMs: number;
    /** Apps returned. @default 10 @minimum 1 @maximum 50 */
    top?: number;
    /** Give up after this many ms. @default 2000 @minimum 100 @maximum 10000 */
    timeoutMs?: number;
}): Promise<ReturnType<typeof import("./powerlog").default>> {
    type R = ReturnType<typeof import("./powerlog").default>;
    const slot = (globalThis as any)[Symbol.for("hyper.telemetry.collector")] as
        { worker: Worker; pending: Map<number, (v: unknown) => void>; seq: number } | undefined;
    if (!slot) return { available: false, reason: "collector is not running" };
    const id = ++slot.seq;
    const timeoutMs = Math.max(100, Math.min(Number(opts.timeoutMs ?? 2000), 10_000));
    return await new Promise<R>(done => {
        const timer = setTimeout(() => { slot.pending.delete(id); done({ available: false, reason: `Powerlog did not answer within ${timeoutMs} ms` }); }, timeoutMs);
        slot.pending.set(id, v => { clearTimeout(timer); done(v as R); });
        slot.worker.postMessage({ type: "powerlog", id, fromMs: opts.fromMs, toMs: opts.toMs, top: opts.top ?? 10 });
    });
}
