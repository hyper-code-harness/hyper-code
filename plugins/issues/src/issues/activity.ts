/**
 * Returns the activity feed of an issue: history batches and comments in time order
 *
 * One entry per change batch (all facts of one update together); a comment is one entry with its text.
 * @param opts.key Visible issue key such as `HYP-42`.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Visible issue key such as `HYP-42`. */
    key: string;
}): Promise<Array<{ at: string; actor: string; kind: "change" | "comment"; changes?: Array<{ kind: string; data: any }>; commentId?: number; body?: string; deleted?: boolean }>> {
    const ref = await ctx.fns.issues.find({ key: opts.key });
    const events = await ctx.fns.procs.db.select({
        sql: `SELECT batch_id::text AS batch, min(created_at) AS at, min(actor_type || ':' || actor_id) AS actor,
                     jsonb_agg(jsonb_build_object('kind', kind, 'data', data) ORDER BY id) AS changes, min(id) AS first
                FROM issues.issue_event WHERE issue_id = ? AND kind <> 'comment'
               GROUP BY batch_id`, params: [ref.id],
    }) as any[];
    const comments = await ctx.fns.procs.db.select({
        sql: `SELECT id::int AS id, created_at AS at, author_type || ':' || author_id AS actor, body, deleted_at IS NOT NULL AS deleted
                FROM issues.comment WHERE issue_id = ?`, params: [ref.id],
    }) as any[];
    return [
        ...events.map(e => ({ at: e.at, actor: e.actor, kind: "change" as const, changes: e.changes })),
        ...comments.map(c => ({ at: c.at, actor: c.actor, kind: "comment" as const, commentId: c.id, body: c.deleted ? "" : c.body, deleted: c.deleted })),
    ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
}
