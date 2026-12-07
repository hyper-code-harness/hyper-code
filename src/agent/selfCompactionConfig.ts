/**
 * Resolves the self-compaction mode and thresholds for one agent
 *
 * Per-agent override (settings scope agent) first, then the global agent.selfCompaction* settings. deltaTokens is already capped at 15% of the model window; window is null for unknown models. Design: docs/proposals/self-compaction.md.
 * @param opts.agentId Agent whose configuration is resolved.
 * @param opts.model Provider-qualified model used for the window; defaults to the agent's model.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Agent whose configuration is resolved. */
        agentId: string;
        /** Provider-qualified model used for the window; defaults to the agent's model. */
        model?: string;
    },
): Promise<{ enabled: boolean; deltaTokens: number; pauseSec: number; criticalPercent: number; window: number | null }> {
    const pick = async (key: string, fallback: any) => {
            const own = await ctx.fns.settings.get({ module: "agent", scopeType: "agent", scopeId: opts.agentId, key });
            if (own !== undefined && own !== null) return own;
            const global = await ctx.fns.settings.get({ module: "agent", scopeType: "global", key });
            return global ?? fallback;
        };
        let model = opts.model;
        if (!model) {
            const row = ((await ctx.fns.procs.db.select({ sql: "SELECT model FROM agents WHERE id = ?", params: [opts.agentId] })) as any[])[0];
            model = String(row?.model ?? "");
        }
        const window = ctx.fns.compaction.contextWindow({ model });
        const enabled = (await pick("selfCompaction", false)) === true;
        const delta = Number(await pick("selfCompactionDelta", 30000)) || 30000;
        const deltaTokens = window ? Math.min(delta, Math.round(window * 0.15)) : delta;
        const pauseSec = Number(await pick("selfCompactionPauseSec", 150)) || 150;
        const criticalPercent = Number(await pick("selfCompactionCritical", 90)) || 90;
        return { enabled, deltaTokens, pauseSec, criticalPercent, window };
}
