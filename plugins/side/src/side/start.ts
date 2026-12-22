const MAX_QUOTE = 16_384;

/**
 * Open a side chat: a hidden fork of a chat that answers a side question on the canvas beside it.
 *
 * Use for "by the way" questions that should not enter the main conversation. The fork sees the chat's whole
 * transcript and model but none of its working state (no plan, goal or delegation — session.fork guarantees it),
 * stays out of the rail, and opens as a `side.chat` tab on the canvas of the HOST chat: the root of a chain of
 * side chats, so a side chat started from inside another side chat lands beside the same main chat. A quote is
 * put at the top of the question; with a question the side chat answers at once, otherwise it waits for the person.
 * @param opts.agentId Chat the side question is about (a side chat is forked itself, its tab goes to its host).
 * @param opts.question Question to send right away. @default none — the side chat waits for input
 * @param opts.quote Text to quote at the top of the first message (selected text), cut to 16 KB.
 * @param opts.messageIdx Index of the message the quote comes from.
 * @param opts.title Title of the side chat and its tab. @default made from the question or the quote
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Chat the side question is about (a side chat is forked itself, its tab goes to its host). */
        agentId: string;
        /** Question to send right away. @default none — the side chat waits for input */
        question?: string;
        /** Text to quote at the top of the first message (selected text), cut to 16 KB. */
        quote?: string;
        /** Index of the message the quote comes from. */
        messageIdx?: number;
        /** Title of the side chat and its tab. @default made from the question or the quote */
        title?: string;
    },
): Promise<{ sideId: string; hostId: string; tabId: number; sent: boolean }> {
    const sourceId = String(opts.agentId ?? "").trim();
    if (!sourceId) throw new Error("side.start: agentId is required");
    const source: any = await ctx.fns.agent.getLive({ id: sourceId });
    if (!source) throw new Error(`side.start: no such chat ${sourceId}`);
    const hostId = String(source.scratchpad?.side?.hostId ?? "").trim() || sourceId;
    const question = String(opts.question ?? "").trim();
    const quote = String(opts.quote ?? "").replace(/\r\n?/g, "\n").trim().slice(0, MAX_QUOTE);
    const seed = (question || quote || String(source.title ?? "")).replace(/\s+/g, " ").trim();
    const title = String(opts.title ?? "").trim().slice(0, 80) || `Side: ${seed.slice(0, 44)}${seed.length > 44 ? "…" : ""}`;

    const side: any = await ctx.fns.session.fork({ id: sourceId, title, visibility: "hidden" });
    const marked: any = await ctx.fns.session.mutateScratchpad({ id: side.id, mutate: (scratchpad: Record<string, any>, now: number) => {
        scratchpad.side = { hostId, sourceId, ...(quote ? { quote } : {}), ...(Number.isInteger(opts.messageIdx) ? { messageIdx: opts.messageIdx } : {}), createdAt: now };
    } });
    side.scratchpad = marked.scratchpad;

    const quoted = quote ? quote.split("\n").map(line => line.trim() ? `> ${line}` : ">").join("\n") + "\n\n" : "";
    let sent = false;
    if (question) {
        await ctx.fns.agent.submitMessage({ agentId: side.id, text: quoted + question, debounceMs: 0 });
        sent = true;
    } else if (quoted) {
        // No question yet: the quote waits in the side chat as context — the model sees it with the person's
        // first question, and it does not start a turn by itself.
        const text = "Quoted from the main chat:\n\n" + quoted.trimEnd();
        const row = await ctx.fns.session.appendMessage({ id: side.id, message: { role: "user", content: text, message_type: "side_quote", excluded_from_cursor: true } as any });
        await ctx.fns.session.appendEvent({ id: side.id, event: { type: "user", text, messageIdx: row.idx, ts: Date.now() } as any });
        await ctx.fns.session.syncAgentState({ agent: side });
    }
    const tab = await ctx.fns.canvas.show({ agentId: hostId, kind: "side.chat", args: { sideId: side.id }, title });
    return { sideId: side.id, hostId, tabId: tab.id, sent };
}
