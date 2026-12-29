/**
 * Reports supported reasoning effort levels for a model route
 *
 * Return the safe reasoning effort choices, default and provider wire mode for a concrete provider/account/model route. Use when rendering controls and before constructing an LLM request.
 * @param opts.model Concrete model route in provider[/account]:modelId form.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Concrete model route in provider[/account]:modelId form. */
        model: string;
    },
): Promise<types.llm.ReasoningProfile> {
    const model = String(opts.model ?? "");
    const m = /^([a-z][\w-]*)(?:\/[\w.-]+)?:(.+)$/.exec(model);
    const provider = m?.[1] ?? "lmstudio";
    const modelId = String(m?.[2] ?? model).toLowerCase();
    // hyper/<node>:<model> relays to the node's upstream provider: answer for that route.
    if (provider === "hyper") {
        const account = /^hyper\/([\w.-]+):/.exec(model)?.[1] ?? "default";
        const node = await ctx.fns.node.get({ name: account }).catch(() => null);
        const upstream = node?.catalog?.find((e) => e.id.toLowerCase() === modelId)?.provider;
        if (upstream && upstream !== "hyper") return ctx.fns.llm.reasoningCapabilities({ model: `${upstream}:${m?.[2]}` });
        if (/^gpt-6/.test(modelId)) return ctx.fns.llm.reasoningCapabilities({ model: `codex:${m?.[2]}` });
    }
    // gpt-6 family rejects effort "none"/"minimal": only low..max on the wire.
    if ((provider === "codex" || provider === "openai") && /^gpt-6/.test(modelId)) {
        return { supported: ["auto", "low", "medium", "high", "xhigh"], defaultEffort: "medium", mode: "openai-effort" };
    }
    if (provider === "codex" || (provider === "openai" && /^gpt-5/.test(modelId))) {
        const xhigh = /gpt-5\.[2-9]|codex-max|5\.6/.test(modelId);
        return { supported: ["auto", "off", "minimal", "low", "medium", "high", ...(xhigh ? ["xhigh" as const] : [])], defaultEffort: "medium", mode: "openai-effort" };
    }
    // Google AI Ultra plan (partner docs): Gemini 4 cannot turn thinking off; Flash-Lite starts at minimal.
    if (provider === "google-ultra") {
        const levels = /flash-lite/.test(modelId) ? ["minimal", "low", "medium", "high"] as const : /hydrogen|neon/.test(modelId) ? ["low", "medium", "high", "xhigh"] as const : ["low", "medium", "high"] as const;
        return { supported: ["auto", ...levels], defaultEffort: "medium", mode: "openai-effort" };
    }
    if (provider === "xai" && /^grok-4(?:\.|$)/.test(modelId)) {
        return { supported: ["auto", "off", "minimal", "low", "medium", "high", "xhigh"], defaultEffort: "medium", mode: "openai-effort" };
    }

    // Anthropic's Models API says which levels a Claude model takes and whether its thinking can be turned off.
    // The two hand-written Claude rules below are the fallback for when that catalogue is unavailable.
    if (provider === "claude-code" || provider === "anthropic-oauth" || provider === "anthropic") {
        const account = /^[a-z][\w-]*\/([\w.-]+):/.exec(model)?.[1];
        const live = await ctx.fns?.llm?.claudeModelCapabilities?.({ modelId, provider, account }).catch(() => null);
        if (live && live.adaptive && live.effort.length) return {
            supported: ["auto", ...(live.canDisable ? ["off" as const] : []), ...live.effort],
            // "auto" keeps its meaning: 4.6 asks for medium, every other model gets no effort and decides itself.
            defaultEffort: /(opus|sonnet)-4-6/.test(modelId) ? "medium" : "off",
            mode: "anthropic-adaptive",
        };
        if (live) return { supported: ["auto", "off"], defaultEffort: "off", mode: "none" };
    }

    // Claude 5: adaptive thinking is always on (the API rejects thinking.type "disabled"), only its effort is
    // chosen — low…max. "auto" sends no effort and lets the model decide, as before levels existed.
    if ((provider === "claude-code" || provider === "anthropic-oauth" || provider === "anthropic") && /(opus|sonnet)-5/.test(modelId)) {
        const max = /opus-5/.test(modelId);
        return { supported: ["auto", "low", "medium", "high", ...(max ? ["xhigh" as const, "max" as const] : [])], defaultEffort: "off", mode: "anthropic-adaptive" };
    }
    if ((provider === "claude-code" || provider === "anthropic-oauth" || provider === "anthropic") && /(opus|sonnet)-4-6/.test(modelId)) {
        const max = /opus-4-6/.test(modelId);
        return { supported: ["auto", "off", "low", "medium", "high", ...(max ? ["max" as const] : [])], defaultEffort: "medium", mode: "anthropic-adaptive" };
    }
    return { supported: ["auto", "off"], defaultEffort: "off", mode: "none" };
}
