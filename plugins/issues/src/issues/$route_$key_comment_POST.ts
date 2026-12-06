/**
 * POST /issues/:key/comment — adds a comment from the issue view.
 * @param opts.req Incoming request with body.
 * @param opts.params Route params with key.
 */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request; params: Record<string, string> }): Promise<Response> {
    return ctx.fns.issues.respond({ req: opts.req, run: async f => ctx.fns.issues.comment({ key: opts.params.key!, body: String(f.body ?? "") }) });
}
