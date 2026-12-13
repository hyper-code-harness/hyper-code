/**
 * Returns one issue by its key, with assignees and sub-issue keys
 * @param opts.key Visible issue key such as `HYP-42`.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Visible issue key such as `HYP-42`. */
    key: string;
}): Promise<types.issues.Issue & { children: string[]; links: Array<{ kind: string; direction: "out" | "in"; key: string }> }> {
    const row = await ctx.fns.issues.find({ key: opts.key });
    const [issue] = await ctx.fns.issues.select({ where: "i.id = ?", params: [row.id] });
    const children = (await ctx.fns.procs.db.select({
        sql: `SELECT issues.issue_key(p.key, p.legacy_hyp_through, i.number) AS key FROM issues.issue i JOIN issues.project p ON p.project_id = i.project_id
               WHERE i.parent_id = ? AND i.archived_at IS NULL ORDER BY i.number`, params: [row.id],
    }) as any[]).map(r => r.key);
    const links = await ctx.fns.procs.db.select({
        sql: `SELECT l.kind, CASE WHEN l.from_id = ? THEN 'out' ELSE 'in' END AS direction, issues.issue_key(p.key, p.legacy_hyp_through, i.number) AS key
                FROM issues.issue_link l
                JOIN issues.issue i ON i.id = CASE WHEN l.from_id = ? THEN l.to_id ELSE l.from_id END
                JOIN issues.project p ON p.project_id = i.project_id
               WHERE l.from_id = ? OR l.to_id = ? ORDER BY l.created_at`,
        params: [row.id, row.id, row.id, row.id],
    }) as any[];
    return { ...issue!, children, links };
}
