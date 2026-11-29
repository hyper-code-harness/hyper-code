/**
 * Opens the read-only mind map page for one `.mindmap.ts` file: `?path=docs/x.mindmap.ts`; with `raw=1` returns the
 * current tree and version as JSON for change polling (ETag = version, 304 when unchanged).
 * @param opts.req Incoming HTTP request.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Incoming HTTP request with `?path=` and optional `raw=1`. */ req: Request }) {
    const q = new URL(opts.req.url).searchParams;
    let m;
    try { m = await ctx.fns.mindmapper.load({ path: q.get("path") ?? "" }); }
    catch (e: any) { return new Response(String(e?.message ?? e), { status: 400 }); }
    const etag = `"${m.version || "none"}"`;
    const headers = { "cache-control": "no-cache", etag };
    if (q.get("raw")) {
        if (opts.req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
        return Response.json({ root: m.root, version: m.version, error: m.error }, { headers });
    }
    const csrf = await ctx.fns.auth.csrfToken({ req: opts.req });
    const html = ctx.fns.mindmapper.page({ path: m.rel, root: m.root, version: m.version, csrf });
    return new Response(html, { headers: { ...headers, "content-type": "text/html; charset=utf-8", "x-frame-options": "SAMEORIGIN" } });
}
