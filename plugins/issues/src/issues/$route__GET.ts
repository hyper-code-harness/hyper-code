/**
 * GET /issues — the Issues screen as an ordinary page (not a canvas tab): the list, or the board with `view=board`
 *
 * Query: `view` (list | board), `project`, `group`, `category`, `assignee` (`me` for the viewer), `q`, `sort`, `open`,
 * `edit`, `status`. Links inside the views point at /rpc addresses; issues/form.js turns them into /issues ones here.
 * The page is the same live `@view` as on the canvas (issues.gridView / issues.boardView), so it refreshes itself.
 * @param opts.req Incoming request.
 */
export default async function (ctx: Context, session: Session | null, opts: { req: Request }): Promise<{ main: string; title: string; status: number }> {
    const u = new URL(opts.req.url);
    const q = (k: string) => u.searchParams.get(k)?.trim() || undefined;
    const board = q("view") === "board";
    let assignee = q("assignee");
    if (assignee === "me") {
        const viewer = await ctx.fns.auth.viewerId({}).catch(() => null);
        assignee = viewer ? `user:${viewer}` : undefined;
    }
    const keys = board ? ["project", "group", "open", "status"] : ["project", "group", "category", "q", "sort", "open", "status"];
    const params: Record<string, unknown> = Object.fromEntries(keys.map(k => [k, q(k)]));
    if (!board) params.assignee = assignee;
    if (q("edit") === "true") params.edit = true;
    for (const k of Object.keys(params)) if (params[k] === undefined) delete params[k];
    const r = await ctx.fns.rpc.render({ fn: board ? "issues.boardView" : "issues.gridView", params, user: (session as any)?.user ?? undefined });
    return { main: `<div class="is-screen">${r.html}</div>`, title: "Issues", status: r.status };
}
