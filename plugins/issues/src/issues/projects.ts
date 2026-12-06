/**
 * Lists Issues projects with their keys, statuses and open issue counts
 */
export default async function (ctx: Context, _session: Session | null, _opts: {} = {}): Promise<Array<types.issues.ProjectSettings & { open: number }>> {
    await ctx.fns.issues.project({});
    return await ctx.fns.procs.db.select({
        sql: `SELECT p.project_id AS "projectId", p.key, p.statuses, COALESCE(h.title, 'Default') AS title,
                     (SELECT count(*)::int FROM issues.issue i WHERE i.project_id = p.project_id
                         AND i.closed_at IS NULL AND i.archived_at IS NULL) AS open
                FROM issues.project p LEFT JOIN projects h ON h.id = p.project_id
               ORDER BY p.project_id = 'default' DESC, p.key`,
    }) as any;
}
