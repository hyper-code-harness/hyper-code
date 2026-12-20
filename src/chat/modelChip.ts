type Model = Parameters<Context["fns"]["chat"]["modelChipDraw"]>[0];
type Opts = {
    /** Agent whose model is shown. */
    agentId: string;
    /** Return the model instead of drawing it — a test reads the words, not the HTML (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/**
 * Draws the model and effort chips of the chat input: "Opus 5.5 ▾" opens the provider/account/model picker,
 * "High ▾" next to it opens the reasoning-effort picker.
 *
 * The main function of the pair (docs/draw-functions.md): reads the agent and the model's reasoning levels, says
 * every word of the chips and returns chat.modelChipDraw of that model; with `onlyModel: true` it returns the
 * model itself (null for an unknown agent). The effort chip is left out when the model has no levels to choose from.
 * @param opts.agentId Agent whose model is shown.
 * @param opts.onlyModel Return the model instead of drawing it. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model | null>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<string>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<string | Model | null> {
    const model = await read();
    return opts.onlyModel ? model : model ? ctx.fns.chat.modelChipDraw(model) : "";

    async function read(): Promise<Model | null> {
        const id = String(opts.agentId ?? "");
        const agent = (ctx.state as any).agent?.[id] ?? await ctx.fns.session.load({ id });
        if (!agent) return null;
        const route = String(agent.model ?? "");
        const name = (route.split(":").pop() || route).replace(/^claude-/, "").replace(/-(\d+)-(\d+)$/, " $1.$2").replace(/-/g, " ").replace(/^\w/, c => c.toUpperCase());
        const requested = String(agent.reasoningEffort ?? "auto");
        const [caps, r] = await Promise.all([
            ctx.fns.llm.reasoningCapabilities({ model: route }).catch(() => null),
            ctx.fns.llm.resolveReasoningEffort({ model: route, effort: requested as any }).catch(() => null),
        ]);
        const applied = String(r?.applied ?? "");
        const names: Record<string, string> = { auto: "Auto", off: "Off", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Max" };
        const hasLevels = !!caps && caps.supported.filter((e: string) => e !== "off" && e !== "auto").length > 0;
        return {
            agentId: id,
            model: { name, route, title: `Provider, account and model · ${route}`, label: `Change model: ${route}` },
            ...(hasLevels ? { effort: {
                name: names[requested] ?? requested,
                title: `Reasoning effort · ${requested === "auto" ? `auto → ${applied}` : requested}`,
                label: `Change reasoning effort: ${requested}`,
            } } : {}),
        };
    }
}
