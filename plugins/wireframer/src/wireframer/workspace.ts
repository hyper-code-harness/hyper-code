/**
 * Renders the page of a Wireframer tab: the toolbar, a pannable canvas of boards, selection and the Code view.
 *
 * The frame of the wireframer.design canvas kind. The page is the same for every design; the boards, their sources and the design's own CSS arrive as `hyper.data` (wireframer.document) when the frame loads. Its styles and its script are the files page.css and page.js beside this function, inlined here.
 * @param opts.lang Lang of the page. @default "en"
 * @param opts.title Document title. @default "Wireframer"
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Lang of the page. @default "en" */
        lang?: string;
        /** Document title. @default "Wireframer" */
        title?: string;
    },
): Promise<string> {
    const esc = (text: string) => ctx.fns.w.escape({ text });
    const [css, boardCss, roots, page] = await Promise.all(["page.css", "board.css", "roots.js", "page.js"].map(name => Bun.file(import.meta.dir + "/" + name).text())) as [string, string, string, string];
    // roots.js first: page.js asks it for the shadow roots of isolated boards
    const js = roots + "\n" + page;
    // The scripts are inlined: they must not be able to end their own element.
    if (/<\/script/i.test(js)) throw new Error("wireframer page.js or roots.js contains a closing script tag");
    if (/<\/style/i.test(css + boardCss)) throw new Error("wireframer page.css or board.css contains a closing style tag");
    const button = (id: string, label: string, title: string, more = "") => `<button class="w-btn" data-tone="neutral" data-size="md" title="${esc(title)}" id="${id}" type="button"${more}><span>${esc(label)}</span></button>`;
    const sep = `<span class="wf-sep" aria-hidden="true"></span>`;
    const tools = `<div class="tools" role="toolbar" aria-label="Canvas tools">`
        + button("wf-boards-btn", "Boards", "Jump to a board ([ and ] step through them)", ` popovertarget="wf-boards"`) + sep
        + button("inspect-toggle", "Select", "Select (V): click a widget or a board caption. Click again or press Esc to leave")
        + button("hand", "Hand", "Hand (H): a click selects nothing, drag to pan. Space pans with any tool")
        + button("browse", "Browse", "Browse (B): walk the mock-up like a page — select and copy text, hover, open what opens. Nothing is selected or sent. Scroll or Space+drag pans")
        + `<output id="inspect-label" aria-live="polite"></output>`
        + button("wf-problems", "", "Problems found in this design", ` popovertarget="wf-problems-list" hidden`)
        + button("zout", "−", "Zoom out") + button("reset", "100%", "Zoom to 100% (1)") + button("zin", "+", "Zoom in") + button("fit", "Fit", "Fit all boards (F)") + sep
        + button("wf-refresh", "Refresh", "Draw the boards again. The tab also does it by itself when a file of the design changes")
        + `</div>`;
    const selection = `<div class="tools wf-context" id="wf-context" role="toolbar" aria-label="Selection" hidden><span id="wf-selected"></span>`
        + button("wf-ask", "✦ Ask agent", "Ask the agent about the selection (Enter)")
        + button("wf-copy", "Copy id", "Copy the widget id")
        + button("wf-parent", "↑ Parent", "Select the enclosing widget or board")
        + button("wf-clear", "×", "Clear the selection (Esc)", ` aria-label="Clear selection"`)
        + `</div>`;
    return `<!doctype html><html lang="${esc(opts.lang ?? "en")}"><head><meta charset="utf-8"><title>${esc(opts.title ?? "Wireframer")}</title><style>${css}</style><style id="wf-board-css">${boardCss}</style></head><body>`
        + tools + selection
        + `<div id="view" tabindex="0" aria-label="Canvas"><div id="scene"><div class="wf-sheet"></div></div></div>`
        + `<script>${js}</script></body></html>`;
}
