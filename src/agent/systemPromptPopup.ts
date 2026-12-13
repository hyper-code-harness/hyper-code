type Model = Parameters<Context["fns"]["agent"]["systemPromptPopupDraw"]>[0];
type Opts = {
    /** Chat whose system prompt is shown or switched. */
    agentId: string;
    /** Switch the chat to this prompt first. */
    name?: string;
    /** Return the model instead of drawing it — a test reads the words, not the HTML (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/**
 * The chat panel's System prompt popup: which named base prompt the chat runs on, and a picker to switch it.
 *
 * Opened from the Context card. Without `name` it shows the current prompt, the choices and their text; with
 * `name` it switches the chat (agent.setSystemPrompt) and shows the result. The switch applies from the next turn.
 *
 * The main function of the pair (docs/draw-functions.md): it answers agent.systemPromptPopupDraw of the model as
 * the popup's HTML; with `onlyModel: true` it returns the model itself, after switching when asked.
 * @param opts.agentId Chat whose system prompt is shown or switched.
 * @param opts.name Switch the chat to this prompt first.
 * @param opts.onlyModel Return the model instead of drawing it. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<Response>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<Response | Model> {
    const model = await read();
    return opts.onlyModel ? model : new Response(ctx.fns.agent.systemPromptPopupDraw(model), { headers: { "content-type": "text/html; charset=utf-8" } });

    async function read(): Promise<Model> {
        const id = String(opts.agentId ?? "");
        let notice: NonNullable<Model["prompt"]>["notice"];
        if (opts.name) {
            try { await ctx.fns.agent.setSystemPrompt({ id, name: String(opts.name) }); notice = { tone: "success", text: `Switched to ${opts.name}. It applies from the next turn.` }; }
            catch (error: any) { notice = { tone: "error", text: String(error?.message ?? error) }; }
        }
        const agent = (ctx.state as any).agent?.[id] ?? await ctx.fns.session.load({ id });
        if (!agent) return { agentId: id, problem: `No chat ${id}.` };
        const base = await ctx.fns.agent.systemPromptBase({ agent });
        const prompts = await ctx.fns.agent.systemPrompts({ agentId: id });
        const current = base.source === "custom" ? "__custom" : base.name;
        return { agentId: id, prompt: {
            current: base.source === "custom" ? "own text" : base.name,
            options: [
                ...prompts.map(p => ({ value: p.name, label: `${p.title}${p.source === "builtin" ? "" : p.source === "project" ? " · project" : " · mine"} · ${p.tokens.toLocaleString("en-US")}t`, selected: p.name === current })),
                // A text given when the chat was made is no named prompt: the picker only says so.
                ...(current === "__custom" ? [{ value: "", label: "Own text given at creation", selected: true, disabled: true }] : []),
            ],
            tokens: Math.ceil(base.text.length / 4).toLocaleString("en-US"),
            text: base.text,
            ...(notice ? { notice } : {}),
            ...(base.missing ? { missing: base.missing } : {}),
        } };
    }
}
