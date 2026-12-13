// The one place that owns the sampling timer. $start calls it at boot, a REPL
// can call it on a running server; either way exactly one timer exists, because
// the previous handle is cleared before a new one is set. The handle lives on a
// process-wide symbol as well as ctx.state, so a plugin reload that rebuilds
// ctx.state.telemetry cannot orphan a still-ticking interval.
const KEY = Symbol.for("hyper.telemetry.processTimer");

/**
 * Start, restart or stop the once-a-minute process sampler; never leaves two timers running.
 *
 * Takes the first sample immediately, then one every `processSampleMs`. No LLM
 * and no Postgres are involved. Returns whether a timer is now running.
 *
 * @param opts.stop Stop sampling instead of (re)starting it. @default false
 * @param opts.everyMs Sampling interval in ms; defaults to config processSampleMs. @minimum 10000
 */
export default async function (ctx: Context, _session: Session | null, opts?: {
    /** Stop sampling instead of (re)starting it. @default false */
    stop?: boolean;
    /** Sampling interval in ms; defaults to config processSampleMs. @minimum 10000 */
    everyMs?: number;
}): Promise<{ running: boolean; everyMs: number; replaced: boolean }> {
    const g = globalThis as any;
    const slot = ((ctx.state as any).telemetry ??= {});
    const old = g[KEY] ?? slot.processTimer;
    if (old) clearInterval(old);
    g[KEY] = undefined;
    slot.processTimer = undefined;

    const config = ctx.fns.procs.config.resolve({ module: "telemetry" }) as ConfigOf<typeof import("./$config").default>;
    const everyMs = Math.max(10_000, Number(opts?.everyMs ?? config.processSampleMs ?? 60_000));
    if (opts?.stop) return { running: false, everyMs, replaced: !!old };

    const tick = () => ctx.fns.telemetry.processRecord({}).catch((error: any) =>
        ctx.fns.procs.log.warn({ event: "telemetry.process.failed", msg: String(error?.message ?? error) }));
    await tick();
    const timer = setInterval(() => { void tick(); }, everyMs);
    timer.unref?.();
    g[KEY] = timer;
    slot.processTimer = timer;
    return { running: true, everyMs, replaced: !!old };
}
