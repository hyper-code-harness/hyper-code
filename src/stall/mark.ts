/**
 * Note what the main thread is doing right now, so a stall record can name it
 *
 * Writes one slot of the shared buffer the stall watcher reads from its own thread: the kind, a label (tool name,
 * route template, turn phase or task name — never code, a raw URL or a secret), the agent, the tool run id and a
 * short hash of evaluated code. Cheap and synchronous; pair every call with stall.done in a finally. Returns the
 * slot token, or -1 when the watchdog is off or every slot of that kind is taken (counted as overflow).
 * @param opts.kind What runs: tool, http, turn, job or sync.
 * @param opts.label Short name of what runs; tabs are replaced and it is cut to fit the slot.
 * @param opts.agentId Agent the work belongs to, when there is one.
 * @param opts.runId Tool run id, so a tool that keeps the process stuck can be stopped with tools.abortRun.
 * @param opts.codeHash Short hash of evaluated code, to tell two evals apart without storing their code.
 */
export default function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** What runs: tool, http, turn, job or sync. */
        kind: types.stall.SlotKind;
        /** Short name of what runs; tabs are replaced and it is cut to fit the slot. */
        label: string;
        /** Agent the work belongs to, when there is one. */
        agentId?: string;
        /** Tool run id, so a tool that keeps the process stuck can be stopped with tools.abortRun. */
        runId?: string;
        /** Short hash of evaluated code, to tell two evals apart without storing their code. */
        codeHash?: string;
    },
): number {
    const st = (ctx.state as any).stall as types.stall.State | undefined;
    if (!st?.enabled || !st.i32 || !st.u8 || !st.f64 || !st.layout) return -1;
    const range = st.layout.groups[opts.kind];
    if (!range) return -1;
    let slot = -1;
    for (let i = range[0]; i < range[1]; i++) if (!st.busy[i]) { slot = i; break; }
    if (slot < 0) { st.overflow++; return -1; }
    const clean = (v: unknown) => String(v ?? "").replace(/[\t\n\r]/g, " ");
    const suspect: types.stall.Suspect = {
        kind: opts.kind,
        label: clean(opts.label).slice(0, 160),
        ...(opts.agentId ? { agentId: clean(opts.agentId) } : {}),
        ...(opts.runId ? { runId: clean(opts.runId) } : {}),
        ...(opts.codeHash ? { codeHash: clean(opts.codeHash) } : {}),
        startedAt: Date.now(),
    };
    st.busy[slot] = true;
    st.slots[slot] = suspect;
    // Seqlock: the generation is odd while the slot is being written; the watcher retries or skips such a read.
    const base = st.layout.headerBytes + slot * st.layout.slotBytes;
    const gen = base >> 2;
    Atomics.add(st.i32, gen, 1);
    const text = [suspect.label, suspect.agentId ?? "", suspect.runId ?? "", suspect.codeHash ?? ""].join("\t");
    const { written } = new TextEncoder().encodeInto(text, st.u8.subarray(base + 16, base + 16 + st.layout.labelBytes));
    st.i32[gen + 1] = written;
    st.f64[(base + 8) >> 3] = suspect.startedAt;
    Atomics.add(st.i32, gen, 1);
    return slot;
}
