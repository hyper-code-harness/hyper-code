/**
 * POST /issues/new — creates an issue from the "New issue" form of a view.
 * @param opts.req Incoming request with project, title and body.
 */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request }): Promise<Response> {
    return ctx.fns.issues.respond({ req: opts.req, run: async f => ctx.fns.issues.create({ project: String(f.project ?? "") || undefined, title: String(f.title ?? ""), body: String(f.body ?? "") }) });
}
