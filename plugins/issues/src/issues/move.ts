/**
 * Moves an issue on the board: optionally to another status, placed before or after another issue
 *
 * The position lives in issue_order, so a reorder alone does not touch the issue or its history. Positions are
 * integers with gaps of 1024; when two neighbours have no gap left, the whole project is renumbered in one statement.
 * @param opts.key Issue being moved.
 * @param opts.status New status name (a column); omitted keeps the status.
 * @param opts.before Put it right before this issue key.
 * @param opts.after Put it right after this issue key.
 * @param opts.priority New priority 0–4 (a column of the board grouped by priority); omitted keeps it.
 * @param opts.assignee Assignee ref (`user:<id>` / `agent:<id>`) added — a column of the board grouped by assignee; `none` only removes `from`.
 * @param opts.from Assignee ref the card was dragged out of; it is removed when it differs from `assignee`.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Issue being moved. */
    key: string;
    /** New status name (a column); omitted keeps the status. */
    status?: string;
    /** Put it right before this issue key. */
    before?: string;
    /** Put it right after this issue key. */
    after?: string;
    /** New priority 0–4 (a column of the board grouped by priority); omitted keeps it. */
    priority?: number;
    /** Assignee ref (`user:<id>` / `agent:<id>`) added — a column of the board grouped by assignee; `none` only removes `from`. */
    assignee?: string;
    /** Assignee ref the card was dragged out of; it is removed when it differs from `assignee`. */
    from?: string;
}): Promise<types.issues.Issue> {
    const db = ctx.fns.procs.db;
    const ref = await ctx.fns.issues.find({ key: opts.key });
    if (opts.status !== undefined && opts.status !== ref.status) await ctx.fns.issues.update({ key: opts.key, status: opts.status });
    if (opts.priority !== undefined || opts.assignee !== undefined) {
        const cur = await ctx.fns.issues.get({ key: opts.key });
        if (opts.priority !== undefined && opts.priority !== cur.priority) await ctx.fns.issues.update({ key: opts.key, priority: opts.priority });
        if (opts.assignee !== undefined && opts.assignee !== opts.from) {
            const add = opts.assignee !== "none" && !cur.assignees.includes(opts.assignee) ? [opts.assignee] : [];
            const remove = opts.from && opts.from !== "none" && cur.assignees.includes(opts.from) ? [opts.from] : [];
            if (add.length || remove.length) await ctx.fns.issues.update({ key: opts.key, addAssignees: add, removeAssignees: remove });
        }
    }
    const anchorKey = opts.before ?? opts.after;
    if (anchorKey) {
        const anchor = await ctx.fns.issues.find({ key: anchorKey });
        if (anchor.projectId !== ref.projectId) throw new Error("issues.move: anchor must be in the same project");
        if (anchor.id === ref.id) throw new Error("issues.move: cannot place an issue next to itself");
        await db.transaction({ fn: async () => {
            const renumber = () => db.run({
                sql: `UPDATE issues.issue_order o SET position = r.n * 1024, updated_at = now()
                        FROM (SELECT issue_id, row_number() OVER (ORDER BY position, issue_id) AS n FROM issues.issue_order WHERE project_id = ?) r
                       WHERE o.issue_id = r.issue_id`, params: [ref.projectId],
            });
            await db.select({ sql: "SELECT 1 FROM issues.project WHERE project_id = ? FOR UPDATE", params: [ref.projectId] });
            for (let attempt = 0; attempt < 2; attempt++) {
                const [a] = await db.select({ sql: "SELECT position FROM issues.issue_order WHERE issue_id = ?", params: [anchor.id] }) as any[];
                const [nb] = await db.select({
                    sql: opts.before
                        ? "SELECT max(position) AS p FROM issues.issue_order WHERE project_id = ? AND position < ? AND issue_id <> ?"
                        : "SELECT min(position) AS p FROM issues.issue_order WHERE project_id = ? AND position > ? AND issue_id <> ?",
                    params: [ref.projectId, a.position, ref.id],
                }) as any[];
                const lo = opts.before ? (nb.p ?? a.position - 2048) : a.position;
                const hi = opts.before ? a.position : (nb.p ?? a.position + 2048);
                if (hi - lo >= 2) {
                    await db.run({ sql: "UPDATE issues.issue_order SET position = ?, updated_at = now() WHERE issue_id = ?", params: [Math.floor((lo + hi) / 2), ref.id] });
                    return;
                }
                await renumber();
            }
            throw new Error("issues.move: could not find a free position");
        } });
        ctx.fns.procs.events.refresh({ topic: "issues", reason: "move" });
    }
    return (await ctx.fns.issues.select({ where: "i.id = ?", params: [ref.id] }))[0]!;
}
