/**
 * Opens the self-compaction switch of a chat in the app popup (the ⓘ panel's Context card).
 * @param opts.agentId Agent whose mode is switched.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Agent whose mode is switched. */
    agentId: string;
}): Promise<Response> {
    const id = String(opts.agentId);
    const cfg = await ctx.fns.agent.selfCompactionConfig({ agentId: id });
    const own = await ctx.fns.settings.get({ module: "agent", scopeType: "agent", scopeId: id, key: "selfCompaction" });
    const global = (await ctx.fns.settings.get({ module: "agent", scopeType: "global", key: "selfCompaction" })) === true;
    const html = ctx.fns.chat.selfCompactionPopupDraw({
        agentId: id,
        choice: own === true ? "on" : own === false ? "off" : "default",
        globalOn: global,
        deltaK: Math.round(cfg.deltaTokens / 1000),
        pauseSec: cfg.pauseSec,
        criticalPercent: cfg.criticalPercent,
    });
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}
