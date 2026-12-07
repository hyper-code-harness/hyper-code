/**
 * Cancels the agent's pending self-compaction sleep and discards a running one
 *
 * Called when a person writes to the agent. A pending sleep job is cancelled silently; a sleep turn already running in
 * its hidden fork is told to stop (scratchpad.selfCompaction.sleepCancelledAt), and agent.sleepTurn discards its result.
 * @param opts.agentId Agent the person wrote to.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent the person wrote to. */
        agentId: string;
    },
): Promise<{ cancelled: number }> {
    const now = Date.now();
    const r = await ctx.fns.procs.db.run({
        sql: "UPDATE jobs SET status = 'cancelled', outcome_reason = 'human_message', next_at = NULL, finished_at = ?, updated_at = ? WHERE agent_id = ? AND runner = 'sleep' AND status = 'running'",
        params: [now, now, opts.agentId],
    });
    const forks = await ctx.fns.procs.db.select({ sql: "SELECT id FROM agents WHERE parent_id = ? AND archived_at IS NULL AND scratchpad::jsonb->>'sleepFor' = ?", params: [opts.agentId, opts.agentId] }).catch(() => []) as any[];
    for (const f of forks) {
        const live = (ctx.state as any).agent?.[String(f.id)];
        try { live?.abortController?.abort(new Error("the person wrote: sleep turn discarded")); } catch { /* already done */ }
    }
    return { cancelled: Number(r.changes ?? 0) + forks.length };
}
