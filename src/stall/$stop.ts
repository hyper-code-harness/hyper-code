/**
 * Stop the stall watchdog: the heartbeat first, then the watcher thread.
 */
export default async function (ctx: Context, _session: Session | null, _opts?: {}) {
    const st = (ctx.state as any).stall as types.stall.State | undefined;
    if (!st) return;
    if (st.beatTimer) clearInterval(st.beatTimer);
    st.beatTimer = null;
    st.worker?.terminate();
    st.worker = null;
    st.enabled = false;
}
