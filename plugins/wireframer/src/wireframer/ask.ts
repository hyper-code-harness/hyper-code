/**
 * Sends the person's instruction about one widget or board of a design to the agent of that canvas.
 *
 * The submit of the Ask agent form. The typed text becomes an ordinary chat turn; what it is about goes to the model as a separate `<design-target>` block resolved on the server (design, board, widget id, source file), and to the chat as a quiet caption under the message. A retry with the same requestId sends nothing twice. Returns an empty answer, which closes the popup.
 * @param opts.agentId Agent whose canvas holds the tab.
 * @param opts.itemId The Wireframer tab the form was opened on.
 * @param opts.id Widget id the form was opened on.
 * @param opts.board Board the widget was picked on (a hint the server checks), for an id that repeats across boards.
 * @param opts.also Other widgets selected with it (Shift+click): the message is about all of them. At most 8.
 * @param opts.text What the person typed.
 * @param opts.requestId Idempotency key made when the form was drawn.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Agent whose canvas holds the tab. */
        agentId: string;
        /** The Wireframer tab the form was opened on. */
        itemId: number;
        /** Widget id the form was opened on. */
        id: string;
        /** Board the widget was picked on (a hint the server checks), for an id that repeats across boards. */
        board?: string;
        /** Other widgets selected with it (Shift+click): the message is about all of them. At most 8. */
        also?: Array<{ id: string; board?: string }>;
        /** What the person typed. */
        text: string;
        /** Idempotency key made when the form was drawn. */
        requestId?: string;
    },
): Promise<Response> {
    const text = String(opts.text ?? "").trim();
    if (!text) throw new Error("Write what to change");
    if (text.length > 2000) throw new Error("The instruction is limited to 2000 characters");
    const tab = await ctx.fns.wireframer.tab({ agentId: String(opts.agentId), itemId: Number(opts.itemId) });
    const target = await ctx.fns.wireframer.resolve({ project: tab.project, file: tab.file, id: String(opts.id ?? ""), ...(opts.board ? { board: String(opts.board) } : {}) });
    const attr = (value: unknown) => ctx.fns.w.escape({ text: String(value ?? "") });
    const others: types.wireframer.Target[] = [];
    for (const one of (Array.isArray(opts.also) ? opts.also : []).slice(0, 8)) {
        const next = await ctx.fns.wireframer.resolve({ project: tab.project, file: tab.file, id: String(one?.id ?? ""), ...(one?.board ? { board: String(one.board) } : {}) });
        if (![target, ...others].some(t => t.id === next.id && t.boardId === next.boardId)) others.push(next);
    }
    const tag = (t: types.wireframer.Target) => `<design-target design="${attr(t.design)}" folder="${attr(t.folder)}" board="${attr(t.boardId)}" caption="${attr(t.board)}" kind="${t.kind}" id="${attr(t.id)}" label="${attr(t.label)}" file="${attr(t.file)}"${t.line ? ` line="${t.line}"` : ""}${t.part ? ` part="${attr(t.part)}"` : ""} tab="${tab.itemId}"/>`;
    const context = [target, ...others].map(tag).join("\n");
    await ctx.fns.agent.submitMessage({
        agentId: tab.agentId, text, context, debounceMs: 100,
        ...(opts.requestId ? { requestId: String(opts.requestId).slice(0, 80) } : {}),
        caption: [target.design, target.board, target.label].filter((v, i, a) => v && a.indexOf(v) === i).join(" › ") + (others.length ? ` + ${others.length} more` : ""),
        captionTitle: [target, ...others].map(t => t.file + " · " + t.id).join("\n"),
    });
    return new Response("", { headers: { "content-type": "text/html; charset=utf-8" } });
}
