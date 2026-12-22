/**
 * How late the stall heartbeat fired: max and 99th percentile in ms since the last reset
 *
 * A late heartbeat means the main thread was busy for that long without reaching the stall threshold. Telemetry
 * reads it once per process sample with reset: true.
 * @param opts.reset Start a new window after reading. @default false
 */
export default function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Start a new window after reading. @default false */
        reset?: boolean;
    },
): { maxMs: number; p99Ms: number } {
    const st = (ctx.state as any).stall as types.stall.State | undefined;
    if (!st) return { maxMs: 0, p99Ms: 0 };
    const sorted = [...st.lag.samples].sort((a, b) => a - b);
    const p99 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))]! : 0;
    const out = { maxMs: Math.round(st.lag.maxMs), p99Ms: Math.round(p99) };
    if (opts.reset) st.lag = { maxMs: 0, samples: [] };
    return out;
}
