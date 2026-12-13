/**
 * Resolves one widget or board of a design from its sources: which board it is on, its caption, label and source file.
 *
 * Use when a message is about a place in a design. Only the id (and the board, as a hint) is taken on trust; board, caption and file come from the manifest and from the board that drew the widget, so a page cannot point a message at another file. An id repeated on several boards resolves to the board named in `board`, else to the first. Throws when the design has no such id, or the named board does not have it.
 * @param opts.project Absolute root of the project containing the design.
 * @param opts.file Project-relative design folder or its studio.json.
 * @param opts.id Widget id, or `screen.<boardId>` for a board.
 * @param opts.board Name of the board the widget was picked on, when an id may repeat across boards.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Absolute root of the project containing the design. */
        project: string;
        /** Project-relative design folder or its studio.json. */
        file: string;
        /** Widget id, or `screen.<boardId>` for a board. */
        id: string;
        /** Name of the board the widget was picked on, when an id may repeat across boards. */
        board?: string;
    },
): Promise<types.wireframer.Target> {
    const id = String(opts.id ?? "");
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/.test(id)) throw new Error("Invalid widget id");
    const doc = await ctx.fns.wireframer.document({ project: opts.project, file: opts.file });
    const owners = doc.boards.filter(b => b.ids.includes(id));
    if (!owners.length) throw new Error(`No "${id}" in ${doc.folder}`);
    const wanted = opts.board ? String(opts.board) : "";
    const board = wanted ? owners.find(b => b.id === wanted) : owners[0]!;
    if (!board) throw new Error(`No "${id}" on board ${wanted.slice(0, 60)} of ${doc.folder}`);
    const sel = `[data-widget-id="${id}"]`;
    let inside = 0, found = false, own = "", title = "", text = "";
    const kept = new Map<string, string>();
    const prefer = [".w-heading-title", ".w-card-head > span", ".w-row-label", ".w-tab-label"];
    let rewriter = new HTMLRewriter()
        .on(sel, { element(el) { if (found) return; found = true; own = el.getAttribute("data-selection-label") ?? ""; title = el.getAttribute("title") ?? el.getAttribute("aria-label") ?? el.getAttribute("placeholder") ?? el.getAttribute("name") ?? ""; if (!el.canHaveContent) return; inside++; el.onEndTag(() => { inside--; }); }, text(t) { if (inside > 0) text += t.text; } });
    for (const part of prefer) rewriter = rewriter.on(sel + " " + part, { text(t) { if (!kept.has(part) || !kept.get(part)!.endsWith("\u0000")) kept.set(part, (kept.get(part) ?? "") + t.text + (t.lastInTextNode ? "\u0000" : "")); } });
    await rewriter.transform(new Response(board.html)).text();
    const first = prefer.map(part => (kept.get(part) ?? "").split("\u0000")[0]!.trim()).find(Boolean);
    const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    const label = decode(own || first || title || text).replace(/\s+/g, " ").trim().slice(0, 120) || id;
    const at = board.where[id];
    return {
        id, kind: id === "screen." + board.id ? "board" : "widget", design: doc.title, folder: doc.folder, boardId: board.id, board: board.caption, label, file: board.file,
        ...(at && at.file === board.file ? { line: at.line } : at ? { part: at.file + ":" + at.line } : {}),
    };
}
