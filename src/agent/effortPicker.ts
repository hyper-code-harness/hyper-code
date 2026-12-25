type Model = Parameters<Context["fns"]["agent"]["effortPickerDraw"]>[0];
type Opts = {
    /** Agent whose effort can be changed. */
    agentId: string;
    /** Return the model instead of drawing it — a test reads the words, not the HTML (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/**
 * Renders the reasoning effort picker opened from the chat composer
 *
 * The main function of the pair (docs/draw-functions.md): reads the agent and the levels its current model
 * supports, says each level's words and which one is asked for now, and answers agent.effortPickerDraw of that
 * model as the popup's HTML; with `onlyModel: true` it returns the model itself (null for an unknown agent, which
 * is answered 404). Each row posts to the selected agent effort route.
 * @param opts.agentId Agent whose effort can be changed.
 * @param opts.onlyModel Return the model instead of drawing it. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model | null>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<Response>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<Response | Model | null> {
    const model = await read();
    if (opts.onlyModel) return model;
    if (!model) return new Response("agent not found", { status: 404 });
    return new Response(ctx.fns.agent.effortPickerDraw(model), { headers: { "content-type": "text/html; charset=utf-8" } });

    async function read(): Promise<Model | null> {
        const id = String(opts.agentId ?? "").trim();
        const target = (ctx.state as any).agent?.[id] ?? await ctx.fns.session.load({ id });
        if (!target) return null;
        const requested = (target.reasoningEffort ?? "auto") as types.llm.ReasoningEffort;
        const caps = await ctx.fns.llm.reasoningCapabilities({ model: target.model });
        const resolved = await ctx.fns.llm.resolveReasoningEffort({ model: target.model, effort: requested });
        const copy: Record<string, { label: string; detail: string; icon: string }> = {
            auto: { label: "Auto", detail: caps.defaultEffort === "off" && caps.mode === "anthropic-adaptive" ? "The model's own default" : `Model recommendation · ${caps.defaultEffort}`, icon: "magic-wand" },
            off: { label: "Off", detail: "Fastest; no deliberate reasoning", icon: "lightning" },
            minimal: { label: "Minimal", detail: "Very quick checks", icon: "gauge" },
            low: { label: "Low", detail: "Fast and quota-conscious", icon: "leaf" },
            medium: { label: "Medium", detail: "Balanced for most work", icon: "scales" },
            high: { label: "High", detail: "Hard debugging and planning", icon: "brain" },
            xhigh: { label: "xHigh", detail: "Long agentic and coding work", icon: "rocket" },
            max: { label: "Max", detail: "Deepest supported reasoning", icon: "sparkle" },
        };
        return {
            agentId: id,
            model: target.model,
            levels: caps.supported.map(effort => ({ effort, ...copy[effort]!, current: effort === requested })),
            ...(resolved.downgraded ? { note: `Requested ${requested}; this model applies ${resolved.applied}.` } : {}),
        };
    }
}
