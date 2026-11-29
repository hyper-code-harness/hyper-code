/**
 * Draws the sandboxed frame of a canvas tab whose page is served by canvas.htmlFrame.
 *
 * Use in the `render` of a canvas kind that declares `frame` (and by the html kind itself). The page is served by its own route under a CSP header with a sandbox directive; the sandbox attribute here is the second lock. No allow-same-origin: the page gets an opaque origin, no cookies and no reach into the app.
 * @param opts.agentId Agent whose canvas holds the tab.
 * @param opts.item The tab to draw.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Agent whose canvas holds the tab. */
    agentId: string;
    /** The tab to draw. */
    item: types.canvas.Item;
}): string {
    const esc = (text: string) => ctx.fns.w.escape({ text });
    const src = `/canvas/${encodeURIComponent(opts.agentId)}/item/${opts.item.id}/frame`;
    return `<iframe data-canvas-frame="${opts.item.id}" sandbox="allow-scripts allow-forms allow-modals allow-pointer-lock allow-downloads allow-popups allow-popups-to-escape-sandbox" src="${esc(src)}" title="${esc(opts.item.title)}" referrerpolicy="no-referrer"></iframe>`;
}
