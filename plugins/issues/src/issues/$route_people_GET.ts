/**
 * GET /issues/people?q=&key= — rows of the assignee search (issues.assigneeOptions) as the person types.
 * @param opts.req Incoming request with `q` and optional `key`.
 */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request }): Promise<Response> {
    const u = new URL(opts.req.url);
    const html = await ctx.fns.issues.assigneeOptions({ q: u.searchParams.get("q") ?? "", key: u.searchParams.get("key") || undefined });
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}
