type Model = Parameters<Context["fns"]["chat"]["contextRingDraw"]>[0];
type Opts = {
    /** Agent whose context is measured. */
    agentId: string;
    /** Return the model instead of drawing it — a test reads the words, not the HTML (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/**
 * Draws the context ring of a chat: how full the model's context window was on the last request.
 *
 * The main function of the pair (docs/draw-functions.md): reads the agent and the usage of its last answer, works
 * out the fill, the colour and the words, and returns chat.contextRingDraw of that model; with `onlyModel: true`
 * it returns the model itself (null before the first answer or for an unknown agent). Grey up to 70 %, amber to
 * 90 %, red beyond; without a known window the token count is shown alone.
 * @param opts.agentId Agent whose context is measured.
 * @param opts.onlyModel Return the model instead of drawing it. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model | null>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<string>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<string | Model | null> {
    const model = await read();
    return opts.onlyModel ? model : model ? ctx.fns.chat.contextRingDraw(model) : "";

    async function read(): Promise<Model | null> {
        const id = String(opts.agentId ?? "");
        const agent = (ctx.state as any).agent?.[id] ?? await ctx.fns.session.load({ id });
        if (!agent) return null;
        const last = ((await ctx.fns.procs.db.select({
            sql: "SELECT payload FROM events WHERE agent_id = ? AND type = 'assistant' ORDER BY idx DESC LIMIT 1",
            params: [id],
        })) as any[])[0];
        let usage: any = null;
        try { usage = last ? JSON.parse(last.payload).usage ?? null : null; } catch { usage = null; }
        const used = usage ? Number(usage.prompt_tokens ?? 0) + Number(usage.completion_tokens ?? 0) : 0;
        if (!used) return null;
        const window = Number(ctx.fns.compaction.contextWindow({ model: String(agent.model) }) ?? 0);
        const k = (n: number) => n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
        const share = window > 0 ? Math.min(1, used / window) : 0;
        const value = share * 100;
        // The same steps w.ring colours by when it is given no tone: amber from 70 %, red from 90 %.
        const fill = value / 100;
        return {
            agentId: id,
            value,
            tone: fill >= 0.9 ? "danger" : fill >= 0.7 ? "warning" : "neutral",
            title: window > 0 ? `Context ${k(used)} of ${k(window)} · ${Math.round(share * 100)}% — click to compact` : `Context ${k(used)} tokens — click to compact`,
            ...(window > 0 ? {} : { label: k(used) }),
        };
    }
}
