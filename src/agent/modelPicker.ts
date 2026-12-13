type Model = Parameters<Context["fns"]["agent"]["modelPickerDraw"]>[0];
type Opts = {
    /** Identifier of the live or persisted agent whose route can be changed. */
    agentId: string;
    /** Return the model instead of drawing it — a test reads the words, not the HTML (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/**
 * Renders the provider, credential account and model picker for one agent.
 *
 * Wraps agent.modelPickerHtml (Subscription type → Model → Account navigation) in a popup. Submitting a model always uses scope=agent, so the action
 * moves only the selected agent; bulk migration remains a separate parked-card
 * action.
 *
 *
 * The main function of the pair (docs/draw-functions.md): it reads the agent and the picker's model
 * (agent.modelPickerHtml) and answers agent.modelPickerDraw of both as the popup's HTML; with `onlyModel: true` it
 * returns the model itself (null without an agent id or for an unknown agent, which are answered 400 and 404).
 * @param opts.agentId Agent whose route should be inspected or changed.
 * @param opts.onlyModel Return the model instead of drawing it. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model | null>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<Response>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<Response | Model | null> {
    const id = String(opts.agentId ?? "").trim();
    const model = id ? await read() : null;
    if (opts.onlyModel) return model;
    if (!id) return new Response("agentId is required", { status: 400 });
    if (!model) return new Response("agent not found", { status: 404 });
    return new Response(ctx.fns.agent.modelPickerDraw(model), { headers: { "content-type": "text/html; charset=utf-8" } });

    async function read(): Promise<Model | null> {
        const agent = (ctx.state as any).agent?.[id] ?? await ctx.fns.session.load({ id });
        if (!agent) return null;
        return { agentId: id, picker: await ctx.fns.agent.modelPickerHtml({ current: String(agent.model ?? ""), mode: "agent", agentId: id, onlyModel: true }) };
    }
}
