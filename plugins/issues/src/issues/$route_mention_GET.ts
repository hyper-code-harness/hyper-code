/**
 * GET /issues/mention?q=&kind=&key= — rows of the @-mention popup (issues.mentionOptions) as the person types.
 * @param opts.req Incoming request with `q` and optional `key`.
 */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request }): Promise<Response> {
    const u = new URL(opts.req.url);
    const html = await ctx.fns.issues.mentionOptions({ q: u.searchParams.get("q") ?? "", kind: u.searchParams.get("kind") === "issues" ? "issues" : "people", key: u.searchParams.get("key") || undefined });
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}
