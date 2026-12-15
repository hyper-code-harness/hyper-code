/**
 * Run one scheduled pass of agent.evictIdle when agent.cacheEviction is on (the default); never two at once.
 *
 * Called every minute by the declared cron task agent-cache-evict (agent/$cron_agent-cache-evict.ts); does nothing
 * while the setting is off, so turning it on or off takes effect on the next tick. The cron task itself is
 * registered by cron.reconcile at server start (or a manual cron.reconcile call).
 * A pass that is still running makes the next tick return at once. Evicts at most 50 agents per pass.
 * @param opts.now Current time in epoch milliseconds, for tests.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Current time in epoch milliseconds, for tests. */
        now?: number;
    },
): Promise<{ ran: boolean; reason?: "disabled" | "busy"; evicted?: number; estMB?: number }> {
    const st = ctx.state as any;
    if (st.agentEvictTickRunning) return { ran: false, reason: "busy" };
    const on = await ctx.fns.settings.get({ module: "agent", scopeType: "global", key: "cacheEviction" });
    if (on !== true) return { ran: false, reason: "disabled" };
    st.agentEvictTickRunning = true;
    try {
        const idleMin = Number(await ctx.fns.settings.getNumber({ module: "agent", scopeType: "global", key: "cacheIdleMinutes", fallback: 15 }));
        const maxMB = Number(await ctx.fns.settings.getNumber({ module: "agent", scopeType: "global", key: "cacheMaxMB", fallback: 2048 }));
        const r = await ctx.fns.agent.evictIdle({
            dryRun: false,
            maxIdleMs: Math.max(1, idleMin) * 60_000,
            maxBytes: Math.max(64, maxMB) * 1e6,
            limit: 50,
            now: opts.now,
        });
        return { ran: true, evicted: r.evicted.length, estMB: Math.round(r.estBytesCached / 1e6) };
    } finally {
        st.agentEvictTickRunning = false;
    }
}
