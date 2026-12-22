/**
 * What the stall watchdog sees now: running slots, timer lateness and the last stalls
 *
 * Use to check the watchdog is on and to see what the main thread is busy with. Never contains code or secrets:
 * slots carry kind, label, agent, tool run id and a code hash only.
 */
export default function (ctx: Context, _session: Session | null, _opts?: {}): {
    enabled: boolean; file: string | null; running: types.stall.Suspect[]; overflow: number;
    lag: { maxMs: number; p99Ms: number }; open: types.stall.StallRecord | null; recent: types.stall.StallRecord[];
} {
    const st = (ctx.state as any).stall as types.stall.State | undefined;
    if (!st) return { enabled: false, file: null, running: [], overflow: 0, lag: { maxMs: 0, p99Ms: 0 }, open: null, recent: [] };
    return {
        enabled: st.enabled,
        file: st.file,
        running: st.slots.filter((s): s is types.stall.Suspect => !!s),
        overflow: st.overflow,
        lag: ctx.fns.stall.lag({}),
        open: st.open,
        recent: st.recent.slice(-10),
    };
}
