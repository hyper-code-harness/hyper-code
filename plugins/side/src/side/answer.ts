/**
 * Run a side question's fork once and put its answer into the host chat's `btw` block, then archive the fork.
 *
 * Called by side.ask (in the background). The fork is claimed like a delegated child answering agent.ask, so the
 * worker never runs it at the same time; the host is never touched except for its one `btw` event, which becomes
 * `done` with the answer or `error` with the reason. The fork is archived either way: continuing the side
 * conversation is side.continue.
 * @param opts.sideId The side question's fork.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** The side question's fork. */
        sideId: string;
    },
): Promise<{ status: "done" | "error"; answer: string; error?: string }> {
    const sideId = String(opts.sideId ?? "").trim();
    const side: any = await ctx.fns.agent.getLive({ id: sideId });
    const mark = side?.scratchpad?.side;
    if (!mark?.hostId || !Number.isInteger(mark.eventIdx)) throw new Error(`side.answer: ${sideId || "(empty)"} is not a side question`);
    const now = Date.now();
    const claimed = await ctx.fns.procs.db.select({
        sql: "UPDATE agents SET run_state = 'running', run_started_at = ?, updated_at = ? WHERE id = ? AND run_state = 'idle' RETURNING id",
        params: [now, now, sideId],
    }) as any[];
    if (!claimed.length) throw new Error(`side.answer: ${sideId} is busy`);
    const quoted = mark.quote ? String(mark.quote).split("\n").map((line: string) => line.trim() ? `> ${line}` : ">").join("\n") + "\n\n" : "";
    const text = quoted + String(mark.question ?? "");
    let status: "done" | "error" = "done";
    let answer = "";
    let error: string | undefined;
    try {
        await ctx.fns.session.appendUserMessage({ id: sideId, text });
        await ctx.fns.session.syncAgentState({ agent: side });
        const response: any = await ctx.fns.agent.run({ agent: side, userText: text, userMessageAlreadyAppended: true });
        answer = String(response?.text ?? "").trim();
        if (!answer) { status = "error"; error = "the side chat gave no answer"; }
    } catch (e: any) {
        status = "error";
        error = String(e?.message ?? e).slice(0, 500);
    } finally {
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'idle', run_started_at = NULL, updated_at = ? WHERE id = ?", params: [Date.now(), sideId] });
    }
    const events = await ctx.fns.session.getEvents({ id: mark.hostId, fromIdx: mark.eventIdx, limit: 1 });
    const before = events.find((e: any) => Number(e.idx ?? mark.eventIdx) === mark.eventIdx) ?? events[0] ?? {};
    const base = before && (before.type === "btw" || before.sideId === sideId) ? before : { type: "btw", sideId, question: mark.question, quote: mark.quote };
    const { idx: _idx, ...rest } = base as any;
    await ctx.fns.session.replaceEventAt({ id: mark.hostId, idx: mark.eventIdx, event: { ...rest, type: "btw", status, answer, ...(error ? { error } : {}), answeredAt: Date.now() } as any });
    ctx.fns.procs.events.refresh({ topic: `agent:${mark.hostId}`, reason: "btw" });
    ctx.fns.procs.events.refresh({ topic: `btw:${sideId}`, reason: "btw-answered" });
    await ctx.fns.session.archive({ id: sideId });
    return { status, answer, ...(error ? { error } : {}) };
}
