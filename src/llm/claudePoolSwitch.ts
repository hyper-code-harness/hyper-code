/**
 * Make one managed Claude account current for every chat of the shared Claude pool and resume their waiting work
 *
 * Use when a person picks the account on the LLM page: the shared pool switches once (the same pointer
 * llm.claudePoolSelect keeps for all Claude chats and relay requests), models and chat settings stay as they are.
 * Chats parked by a Claude limit are released, and idle Claude chats whose work waits — a later automatic retry, or
 * messages left unanswered by a failed turn — run now. Running chats and work discarded with Stop are left alone.
 * Throws when the pool is off, or the account is missing, spent or needs a new sign-in.
 * @param opts.account Managed Claude account (oauth_credentials account name) to make current.
 * @param opts.now Epoch milliseconds for deterministic tests; defaults to the current clock.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Managed Claude account (oauth_credentials account name) to make current. */
        account: string;
        /** Epoch milliseconds for deterministic tests; defaults to the current clock. */
        now?: number;
    },
): Promise<{ account: string; previous: string | null; released: string[]; resumed: string[] }> {
    const account = String(opts.account ?? "").trim();
    if (!account) throw new Error("Choose a Claude account");
    const now = opts.now ?? Date.now();
    const before = await ctx.fns.llm.claudePoolSelect({ readOnly: true });
    if (!before.enabled) throw new Error("Shared Claude subscription pool is disabled");
    const pool = await ctx.fns.llm.claudePoolSelect({ preferredAccount: account });

    const rows = (await ctx.fns.procs.db.select({
        sql: `SELECT id, scratchpad FROM agents
               WHERE archived_at IS NULL AND (model LIKE 'claude-code%' OR model LIKE 'anthropic-oauth%')`,
        params: [],
    })) as Array<{ id: string; scratchpad: unknown }>;
    const released: string[] = [];
    for (const row of rows) {
        let parked: { provider?: string } | null = null;
        try { parked = (typeof row.scratchpad === "string" ? JSON.parse(row.scratchpad) : row.scratchpad as any)?.parked ?? null; } catch { parked = null; }
        if (!parked || !/^(claude-pool|claude-code|anthropic-oauth)$/.test(String(parked.provider ?? ""))) continue;
        const r = await ctx.fns.agent.unpark({ id: String(row.id), reason: "model-switch", now });
        if (r.wasParked) released.push(String(row.id));
    }
    // Same rule as agent.setModel: a switch is "continue now" for work that waits.
    const resumed = (await ctx.fns.procs.db.run({
        sql: `UPDATE agents a SET next_run_at = ?, updated_at = ?
               WHERE a.archived_at IS NULL AND a.run_state = 'idle' AND a.run_token IS NULL
                 AND (a.model LIKE 'claude-code%' OR a.model LIKE 'anthropic-oauth%')
                 AND (a.next_run_at > ? OR (a.next_run_at IS NULL AND a.last_error IS NOT NULL
                      AND (SELECT COALESCE(MAX(m.idx), -1) FROM messages m
                            WHERE m.agent_id = a.id AND m.role = 'user' AND m.excluded_from_cursor = 0) > a.last_processed_msg_idx))
               RETURNING a.id`,
        params: [now, now, now],
    })).rows.map((r: any) => String(r.id));
    if (released.length || resumed.length) { try { ctx.fns.agent.wakeWorker({}); } catch {} }
    ctx.fns.procs.log.info({ event: "llm.claude-pool.switch", account: pool.account, previous: before.account, released: released.length, resumed: resumed.length });
    for (const topic of ["llm-accounts", "llm-usage"]) { try { ctx.fns.procs.events.refresh({ topic, reason: "claude account switch" }); } catch {} }
    return { account: String(pool.account), previous: before.account, released, resumed };
}
