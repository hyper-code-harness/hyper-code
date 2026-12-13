/**
 * Reads issues in the public shape, filtered by a WHERE fragment over alias `i` (issue) and `p` (project)
 *
 * Internal building block of get and list; callers pass trusted SQL and their own parameters.
 * @param opts.where SQL condition over `i` and `p`, with `?` placeholders.
 * @param opts.params Values for the placeholders.
 * @param opts.limit Maximum rows. @default 200
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** SQL condition over `i` and `p`, with `?` placeholders. */
    where: string;
    /** Values for the placeholders. */
    params?: unknown[];
    /** Maximum rows. @default 200 */
    limit?: number;
}): Promise<types.issues.Issue[]> {
    return await ctx.fns.procs.db.select({
        sql: `SELECT i.id::int AS id, issues.issue_key(p.key, p.legacy_hyp_through, i.number) AS key, i.project_id AS "projectId", i.number, i.title, i.body,
                     i.status, COALESCE((SELECT s->>'category' FROM jsonb_array_elements(p.statuses) s WHERE s->>'name' = i.status), 'todo') AS category,
                     i.priority, i.labels,
                     (SELECT issues.issue_key(pp.key, pp.legacy_hyp_through, pi.number) FROM issues.issue pi JOIN issues.project pp ON pp.project_id = pi.project_id WHERE pi.id = i.parent_id) AS "parentKey",
                     i.milestone_id::int AS "milestoneId", i.due_at AS "dueAt",
                     COALESCE((SELECT array_agg(a.assignee_type || ':' || a.assignee_id ORDER BY a.created_at)
                                 FROM issues.issue_assignee a WHERE a.issue_id = i.id), '{}') AS assignees,
                     i.created_by_type || ':' || i.created_by_id AS "createdBy",
                     o.position, i.closed_at AS "closedAt", i.archived_at AS "archivedAt",
                     i.created_at AS "createdAt", i.updated_at AS "updatedAt"
                FROM issues.issue i
                JOIN issues.project p ON p.project_id = i.project_id
                LEFT JOIN issues.issue_order o ON o.issue_id = i.id
               WHERE ${opts.where}
               ORDER BY o.position NULLS LAST, i.id
               LIMIT ${Math.max(1, Math.min(1000, Math.floor(opts.limit ?? 200)))}`,
        params: opts.params ?? [],
    }) as types.issues.Issue[];
}
