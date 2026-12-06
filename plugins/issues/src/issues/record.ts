/**
 * Writes history rows for one change batch of an issue
 *
 * Every row of one call of create/update/move/link shares the batch id, so the feed shows them as one entry.
 * @param opts.issueId Internal issue id.
 * @param opts.batchId Shared id of this change.
 * @param opts.actor Who made the change.
 * @param opts.events Facts, e.g. `{ kind: "status", data: { from, to } }`.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Internal issue id. */
    issueId: number;
    /** Shared id of this change. */
    batchId: string;
    /** Who made the change. */
    actor: types.issues.ActorRef;
    /** Facts, e.g. `{ kind: "status", data: { from, to } }`. */
    events: Array<{ kind: string; data?: Record<string, unknown> }>;
}): Promise<void> {
    for (const e of opts.events) {
        await ctx.fns.procs.db.run({
            sql: `INSERT INTO issues.issue_event (issue_id, batch_id, actor_type, actor_id, kind, data) VALUES (?, ?::uuid, ?, ?, ?, ?::jsonb)`,
            params: [opts.issueId, opts.batchId, opts.actor.type, opts.actor.id, e.kind, JSON.stringify(e.data ?? {})],
        });
    }
}
