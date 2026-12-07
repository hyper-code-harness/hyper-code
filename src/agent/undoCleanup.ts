/**
 * Undoes a self-compaction cleanup: marks it and its folds undone, so agent.applyFolds stops applying them
 *
 * The originals were never removed, so the next request carries them in full again. Memory notes written in the cleanup
 * stay — they are edited separately. Records a `cleanup` event with status "undone".
 * @param opts.agentId Agent the cleanup belongs to.
 * @param opts.cleanupId Cleanup id.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent the cleanup belongs to. */
        agentId: string;
        /** Cleanup id. */
        cleanupId: number;
    },
): Promise<{ undone: number }> {
    const now = Date.now();
    const c = await ctx.fns.procs.db.run({ sql: "UPDATE agent_cleanups SET undone_at = ? WHERE id = ? AND agent_id = ? AND undone_at IS NULL", params: [now, opts.cleanupId, opts.agentId] });
    if (!c.changes) return { undone: 0 };
    const f = await ctx.fns.procs.db.run({ sql: "UPDATE agent_folds SET undone_at = ? WHERE cleanup_id = ? AND undone_at IS NULL", params: [now, opts.cleanupId] });
    await ctx.fns.session.appendEvent({ id: opts.agentId, event: { type: "cleanup", agentId: opts.agentId, cleanupId: opts.cleanupId, status: "undone", folds: [] } }).catch(() => undefined);
    return { undone: Number(f.changes ?? 0) };
}
