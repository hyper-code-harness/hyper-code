/**
 * POST /issues/move — a dropped board card: new status, priority or assignee and the card it was dropped before.
 * @param opts.req Incoming request with key, status and before (optional).
 */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request }): Promise<Response> {
    return ctx.fns.issues.respond({ req: opts.req, run: async f => ctx.fns.issues.move({
        key: String(f.key ?? ""), status: String(f.status ?? "") || undefined,
        before: String(f.before ?? "") || undefined, after: String(f.after ?? "") || undefined,
        priority: f.priority !== undefined && f.priority !== "" ? Number(f.priority) : undefined,
        assignee: String(f.assignee ?? "") || undefined, from: String(f.from ?? "") || undefined,
    }) });
}
