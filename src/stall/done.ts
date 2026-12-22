/**
 * Free the slot stall.mark took once that work has finished
 *
 * Call in the finally that pairs every stall.mark; a token of -1 (watchdog off, slots full) is ignored.
 * @param opts.token Slot token returned by stall.mark.
 */
export default function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Slot token returned by stall.mark. */
        token: number;
    },
): void {
    const st = (ctx.state as any).stall as types.stall.State | undefined;
    const slot = opts.token;
    if (slot < 0 || !st?.i32 || !st.layout || !st.busy[slot]) return;
    const gen = (st.layout.headerBytes + slot * st.layout.slotBytes) >> 2;
    Atomics.add(st.i32, gen, 1);
    st.i32[gen + 1] = 0;
    Atomics.add(st.i32, gen, 1);
    st.busy[slot] = false;
    st.slots[slot] = null;
}
