/**
 * Self-compaction metrics from the cleanups table: how often, why, how much saved, how much undone and recalled
 *
 * One row per reason (self, end_of_run, critical, sleep) plus a total: cleanups, applied / nothing / discarded / undone,
 * folds, tokens folded, median size before and after. `recalls` counts recall/historySql calls that read folded rows
 * (tool calls named recall or historySql after the fold was made). `autoCompactions` counts ordinary auto-compactions
 * of the same agents over the period, for comparison with agents where the mode is off.
 * @param opts.sinceMs Period start in ms. @default 7 days ago
 * @param opts.agentId Only this agent.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Period start in ms. @default 7 days ago */
        sinceMs?: number;
        /** Only this agent. */
        agentId?: string;
    } = {},
): Promise<{ since: number; agents: number; byReason: Array<Record<string, number | string>>; recalls: number; autoCompactions: number }> {
    const since = Number(opts.sinceMs ?? Date.now() - 7 * 86_400_000);
    const agentFilter = opts.agentId ? "AND c.agent_id = ?" : "";
    const params: any[] = opts.agentId ? [since, opts.agentId] : [since];
    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT COALESCE(c.reason, 'total') AS reason,
                     count(DISTINCT c.id)::int AS cleanups,
                     count(DISTINCT c.id) FILTER (WHERE c.status = 'applied' AND c.undone_at IS NULL)::int AS applied,
                     count(DISTINCT c.id) FILTER (WHERE c.status = 'nothing')::int AS kept,
                     count(DISTINCT c.id) FILTER (WHERE c.status = 'discarded')::int AS discarded,
                     count(DISTINCT c.id) FILTER (WHERE c.undone_at IS NOT NULL AND c.status <> 'discarded')::int AS undone,
                     count(f.id)::int AS folds,
                     COALESCE(sum(f.tokens) FILTER (WHERE f.undone_at IS NULL), 0)::int AS tokens_folded,
                     COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY c.before_tokens), 0)::int AS median_before,
                     COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY c.after_tokens), 0)::int AS median_after
              FROM agent_cleanups c LEFT JOIN agent_folds f ON f.cleanup_id = c.id
              WHERE c.created_at >= ? ${agentFilter}
              GROUP BY ROLLUP (c.reason) ORDER BY reason`,
        params,
    }) as any[];
    const agents = Number(((await ctx.fns.procs.db.select({ sql: `SELECT count(DISTINCT agent_id)::int AS n FROM agent_cleanups c WHERE c.created_at >= ? ${agentFilter}`, params })) as any[])[0]?.n ?? 0);
    const recalls = Number(((await ctx.fns.procs.db.select({
        sql: `SELECT count(*)::int AS n FROM messages m
              WHERE m.role = 'assistant' AND m.ts >= ? ${opts.agentId ? "AND m.agent_id = ?" : ""}
                AND m.agent_id IN (SELECT agent_id FROM agent_folds)
                AND m.tool_calls::text ~ '"name": ?"(recall|historySql)"'`,
        params,
    })) as any[])[0]?.n ?? 0);
    const autoCompactions = Number(((await ctx.fns.procs.db.select({
        sql: `SELECT count(*)::int AS n FROM events e WHERE e.type = 'compaction_completed' AND e.ts >= ? ${opts.agentId ? "AND e.agent_id = ?" : ""}
                AND e.agent_id IN (SELECT agent_id FROM agent_cleanups)`,
        params,
    })) as any[])[0]?.n ?? 0);
    return { since, agents, byReason: rows, recalls, autoCompactions };
}
