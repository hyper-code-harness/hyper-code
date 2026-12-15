/**
 * Re-check the spent accounts of the shared Claude pool against live quota and resume the agents parked on it
 *
 * Use on a schedule and after a quota reset. Reads the live quota of every account the pool counts as spent
 * (a reset done by hand outside Hyper, or a cooldown set from a misread 429, shows up only there), lets
 * llm.claudePoolSelect decide availability again, clears the cooldown of accounts that came back, and — when the
 * pool has an account — releases the agents parked by a Claude pool limit so their interrupted work continues. An
 * agent parked on one model's own limit is released only when some account serves that model again. A no-op
 * while the pool is disabled.
 * @param opts.refresh Read each spent account's quota from the provider first; false only re-evaluates what is stored. @default true
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Read each spent account's quota from the provider first. @default true */
        refresh?: boolean;
    },
): Promise<{ checked: string[]; unblocked: string[]; released: string[] }> {
    const before = await ctx.fns.llm.claudePoolSelect({ readOnly: true });
    if (!before.enabled) return { checked: [], unblocked: [], released: [] };
    // An account waiting for a new sign-in has no quota to come back.
    const checked = before.accounts.filter(a => !a.available && !a.needsReconnect).map(a => a.account);
    if (opts.refresh !== false) {
        for (const account of checked) {
            await ctx.fns.llm.refreshUsage({ provider: "anthropic-oauth", account, accounts: [{ provider: "anthropic-oauth", account }], maxAgeMs: 0, timeoutMs: 5000, preserveOnFailure: true })
                .catch(() => []);
        }
    }
    const after = await ctx.fns.llm.claudePoolSelect({});
    const unblocked = after.accounts.filter(a => a.available && checked.includes(a.account)).map(a => a.account);
    for (const account of unblocked) {
        await ctx.fns.procs.db.run({ sql: "DELETE FROM kv WHERE key IN (?, ?)", params: [`llm:claude-pool:blocked:${account}`, `llm:claude-pool:blocked-at:${account}`] });
        ctx.fns.procs.log.info({ event: "llm.claude-pool.unblocked", account, reason: "recheck" });
    }

    const released: string[] = [];
    if (after.account) {
        const rows = (await ctx.fns.procs.db.select({
            sql: "SELECT id, scratchpad FROM agents WHERE archived_at IS NULL AND scratchpad::jsonb->'parked' IS NOT NULL",
            params: [],
        })) as Array<{ id: string; scratchpad: unknown }>;
        const servesModel = new Map<string, boolean>();
        for (const row of rows) {
            let parked: { provider?: string; limitModel?: string } | null = null;
            try { parked = (typeof row.scratchpad === "string" ? JSON.parse(row.scratchpad) : row.scratchpad as any)?.parked ?? null; } catch { parked = null; }
            if (!parked || !/^(claude-pool|claude-code|anthropic-oauth)$/.test(String(parked.provider ?? ""))) continue;
            if (parked.limitModel) {
                const model = parked.limitModel;
                if (!servesModel.has(model)) {
                    const pool = await ctx.fns.llm.claudePoolSelect({ readOnly: true, model });
                    servesModel.set(model, pool.accounts.some(a => a.available && !((a.modelBlockedUntil ?? 0) > Date.now())));
                }
                if (!servesModel.get(model)) continue;
            }
            const r = await ctx.fns.agent.unpark({ id: String(row.id), reason: "wake" });
            if (r.wasParked) released.push(String(row.id));
        }
    }
    if (unblocked.length || released.length) {
        ctx.fns.procs.log.info({ event: "llm.claude-pool.recheck", account: after.account, unblocked: unblocked.length, released: released.length });
        for (const topic of ["llm-accounts", "llm-usage"]) { try { ctx.fns.procs.events.refresh({ topic, reason: "claude pool recheck" }); } catch {} }
    }
    return { checked, unblocked, released };
}
