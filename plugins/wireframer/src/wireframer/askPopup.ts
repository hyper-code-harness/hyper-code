/**
 * Draws the Ask agent form for one widget or board of an open Wireframer tab.
 *
 * The popup of the wireframer.design canvas kind: the page sends the selected id, the shell opens this form beside it. What the message is about is resolved here from the board sources and shown in the form; sending goes to wireframer.ask with the same tab and id.
 * @param opts.agentId Agent whose canvas holds the tab (set by the server).
 * @param opts.itemId The Wireframer tab (set by the server).
 * @param opts.id Selected widget id, or `screen.<boardId>`.
 * @param opts.board Board the widget was picked on (a hint the server checks), for an id that repeats across boards.
 * @param opts.also Other widgets selected with it (Shift+click). At most 8.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Agent whose canvas holds the tab (set by the server). */
        agentId: string;
        /** The Wireframer tab (set by the server). */
        itemId: number;
        /** Selected widget id, or `screen.<boardId>`. */
        id: string;
        /** Board the widget was picked on (a hint the server checks), for an id that repeats across boards. */
        board?: string;
        /** Other widgets selected with it (Shift+click). At most 8. */
        also?: Array<{ id: string; board?: string }>;
    },
): Promise<string> {
    const w = ctx.fns.w;
    const esc = (text: unknown) => w.escape({ text: String(text ?? "") });
    const tab = await ctx.fns.wireframer.tab({ agentId: String(opts.agentId), itemId: Number(opts.itemId) });
    const target = await ctx.fns.wireframer.resolve({ project: tab.project, file: tab.file, id: String(opts.id ?? ""), ...(opts.board ? { board: String(opts.board) } : {}) });
    // The others are resolved here too: what the form says it is about is what will be sent.
    const also: Array<{ id: string; board: string }> = [];
    for (const one of (Array.isArray(opts.also) ? opts.also : []).slice(0, 8)) {
        const next = await ctx.fns.wireframer.resolve({ project: tab.project, file: tab.file, id: String(one?.id ?? ""), ...(one?.board ? { board: String(one.board) } : {}) }).catch(() => null);
        if (next && !(next.id === target.id && next.boardId === target.boardId) && !also.some(a => a.id === next.id && a.board === next.boardId)) also.push({ id: next.id, board: next.boardId });
    }
    const params = { agentId: tab.agentId, itemId: tab.itemId, id: target.id, board: target.boardId, ...(also.length ? { also } : {}), requestId: crypto.randomUUID() };
    const about = [target.board, target.label].filter((v, i, a) => v && a.indexOf(v) === i).join(" › ") + (also.length ? ` + ${also.length} more` : "");
    // The chat's own field (w.composer): the place it is about above the text, the round send button inside.
    const html = w.composer({
        popup: { method: "wireframer.ask", params },
        placeholder: "What would you like to change?",
        hint: "Enter sends · Shift+Enter makes a new line · Esc closes",
        maxlength: 2000,
        above: `<span class="w-composer-about" title="${esc([target.file + " · " + target.id, ...also.map(a => a.id)].join("\n"))}" ${w.marks({ role: "ask-target" })}>${esc(about)}</span>`,
        below: `<div class="w-composer-error" role="status" data-popup-error hidden></div>`,
        attrs: { "data-popup-stay": true, "data-form": "ask-agent", "aria-label": "Ask agent" },
    });
    return ctx.fns.ui.popupContent({ title: "Ask agent", kind: "anchored", html });
}
