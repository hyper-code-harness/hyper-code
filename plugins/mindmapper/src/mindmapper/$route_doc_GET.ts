/**
 * Returns the article of one mind map branch as a sanitized HTML fragment for the map's article popup:
 * `?map=docs/x.mindmap.ts&doc=queue.md`. 404 with a short note (and a "create" button for .md) when the article file does not exist yet.
 * @param opts.req Incoming HTTP request.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Incoming HTTP request with `?map=` and `?doc=`. */ req: Request }) {
    const q = new URL(opts.req.url).searchParams;
    const headers = { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", "x-content-type-options": "nosniff" };
    try {
        const d = await ctx.fns.mindmapper.doc({ map: q.get("map") ?? "", doc: q.get("doc") ?? "" });
        const src = `<a class="src" href="/files?path=${encodeURIComponent(d.rel)}" target="_top">${Bun.escapeHTML(d.rel)}</a>`;
        if (!d.exists) return new Response(`<p class="missing">Статьи ещё нет: ${Bun.escapeHTML(d.rel)}</p>${d.format === "md" ? `<p><button class="create" data-act="create">Создать ${Bun.escapeHTML(d.rel.split("/").pop()!)}</button></p>` : ""}`, { status: 404, headers });
        return new Response(`<div class="doc-src">${src}</div><article data-fragment="${Bun.escapeHTML(d.fragment)}">${d.html}</article>`, { headers });
    } catch (e: any) {
        return new Response(`<p class="missing">${Bun.escapeHTML(String(e?.message ?? e))}</p>`, { status: 400, headers });
    }
}
