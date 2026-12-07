/**
 * Returns the agent's open cleanup (one tidy-up of its context), creating it when there is none
 *
 * A cleanup groups everything done in one tidy-up — folds, a stage hand-off, memory notes — under one id shown as
 * `cl-<id>`. It stays open until agent.closeCleanup records the size after it; a fold made outside any prompt opens one
 * with reason "self". Returns the id.
 * @param opts.agentId Agent being tidied.
 * @param opts.reason Why: "self", "end_of_run", "critical", "sleep".
 * @param opts.beforeTokens Context size when it started, when known.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent being tidied. */
        agentId: string;
        /** Why: "self", "end_of_run", "critical", "sleep". */
        reason?: string;
        /** Context size when it started, when known. */
        beforeTokens?: number;
    },
): Promise<number> {
    const open = (await ctx.fns.procs.db.select({ sql: "SELECT id FROM agent_cleanups WHERE agent_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1", params: [opts.agentId] }) as any[])[0];
    if (open) return Number(open.id);
    const res = await ctx.fns.procs.db.run({
        sql: "INSERT INTO agent_cleanups (agent_id, reason, status, before_tokens, created_at) VALUES (?, ?, 'open', ?, ?) RETURNING id",
        params: [opts.agentId, opts.reason ?? "self", opts.beforeTokens ?? null, Date.now()],
    });
    return Number((res.rows as any[])[0].id);
}
