/**
 * Draws the model and effort chips of the chat input: "Opus 5.5 ▾" opens the provider/account/model picker,
 * "High ▾" next to it opens the reasoning-effort picker.
 *
 * The effort chip is left out when the current model has no reasoning levels to choose from. Reads the agent and
 * the model's reasoning levels; the chips themselves are drawn by chat.modelChipDraw.
 * @param opts.agentId Agent whose model is shown.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Agent whose model is shown. */
    agentId: string;
}): Promise<string> {
    const id = String(opts.agentId ?? "");
    const agent = (ctx.state as any).agent?.[id] ?? await ctx.fns.session.load({ id });
    if (!agent) return "";
    const model = String(agent.model ?? "");
    const requested = String(agent.reasoningEffort ?? "auto");
    const caps = await ctx.fns.llm.reasoningCapabilities({ model }).catch(() => null);
    const r = await ctx.fns.llm.resolveReasoningEffort({ model, effort: requested as any }).catch(() => null);
    return ctx.fns.chat.modelChipDraw({ agentId: id, model, effort: requested, applied: String(r?.applied ?? ""), supported: caps?.supported ?? [] });
}
