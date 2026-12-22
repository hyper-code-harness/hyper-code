const MAX_QUOTE = 16_384;

/**
 * Ask a "by the way" question about a chat; the answer appears as a block in that chat's feed.
 *
 * Use for a side question that must not enter the main conversation. A hidden fork of the HOST chat (the chat
 * itself, or the host of a side chat the question was asked from) answers it in the background: it sees the whole
 * transcript and model but none of the host's working state (session.fork guarantees it). The host gets one
 * `btw` event — shown in its feed, never part of its model context — that turns from pending into the answer;
 * the fork is archived once it has answered. A running host turn is not interrupted. The block offers to continue
 * the side conversation as an ordinary chat (side.continue) or to hand the answer to the agent (side.send).
 * @param opts.agentId Chat the question is about.
 * @param opts.question The question. @default "Explain this." when a quote is given
 * @param opts.quote Selected text the question is about, put at the top of the question; cut to 16 KB.
 * @param opts.messageIdx Index of the message the quote comes from.
 * @param opts.wait Await the answer instead of answering in the background (tests, scripts). @default false
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Chat the question is about. */
        agentId: string;
        /** The question. @default "Explain this." when a quote is given */
        question?: string;
        /** Selected text the question is about, put at the top of the question; cut to 16 KB. */
        quote?: string;
        /** Index of the message the quote comes from. */
        messageIdx?: number;
        /** Await the answer instead of answering in the background (tests, scripts). @default false */
        wait?: boolean;
    },
): Promise<{ sideId: string; hostId: string; eventIdx: number }> {
    const sourceId = String(opts.agentId ?? "").trim();
    if (!sourceId) throw new Error("side.ask: agentId is required");
    const source: any = await ctx.fns.agent.getLive({ id: sourceId });
    if (!source) throw new Error(`side.ask: no such chat ${sourceId}`);
    const hostId = String(source.scratchpad?.side?.hostId ?? "").trim() || sourceId;
    const quote = String(opts.quote ?? "").replace(/\r\n?/g, "\n").trim().slice(0, MAX_QUOTE);
    const question = String(opts.question ?? "").trim() || (quote ? "Explain this." : "");
    if (!question) throw new Error("side.ask: ask a question, e.g. /btw what does this mean?");

    const seed = question.replace(/\s+/g, " ").trim();
    const title = `btw: ${seed.slice(0, 44)}${seed.length > 44 ? "…" : ""}`;
    const side: any = await ctx.fns.session.fork({ id: hostId, title, visibility: "hidden" });
    const now = Date.now();
    const event = {
        type: "btw", sideId: side.id, question, ...(quote ? { quote } : {}),
        ...(Number.isInteger(opts.messageIdx) ? { messageIdx: opts.messageIdx } : {}), status: "pending", ts: now,
    };
    const { idx: eventIdx } = await ctx.fns.session.appendEvent({ id: hostId, event: event as any, ts: now });
    const marked: any = await ctx.fns.session.mutateScratchpad({ id: side.id, mutate: (scratchpad: Record<string, any>) => {
        scratchpad.side = { hostId, sourceId, eventIdx, question, ...(quote ? { quote } : {}), createdAt: now };
    } });
    side.scratchpad = marked.scratchpad;

    const answering = ctx.fns.side.answer({ sideId: side.id });
    if (opts.wait) await answering;
    else answering.catch((error: any) => ctx.fns.procs.log.warn({ event: "side.answer.failed", sideId: side.id, msg: String(error?.message ?? error) }));
    return { sideId: side.id, hostId, eventIdx };
}
