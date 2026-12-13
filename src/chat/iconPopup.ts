type Model = Parameters<Context["fns"]["chat"]["iconPopupDraw"]>[0];
type Opts = {
    /** Agent whose icon changes. */
    agentId: string;
    /** Return the model instead of drawing it — a test reads the words, not the HTML (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/**
 * Opens the icon editor of a chat in the app popup: an emoji on a colour, pasted SVG, or back to the model logo.
 *
 * The main function of the pair (docs/draw-functions.md): reads the chat's icon and model and answers
 * chat.iconPopupDraw of that model as the popup's HTML; with `onlyModel: true` it returns the model itself (null
 * for an unknown chat, which is answered 404).
 * @param opts.agentId Agent whose icon changes.
 * @param opts.onlyModel Return the model instead of drawing it. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model | null>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<Response>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<Response | Model | null> {
    const model = await read();
    if (opts.onlyModel) return model;
    if (!model) return new Response("agent not found", { status: 404 });
    return new Response(ctx.fns.chat.iconPopupDraw(model), { headers: { "content-type": "text/html; charset=utf-8" } });

    async function read(): Promise<Model | null> {
        const id = String(opts.agentId ?? "");
        const agent = (ctx.state as any).agent?.[id] ?? await ctx.fns.session.load({ id });
        if (!agent) return null;
        return { agentId: id, heading: `Icon · ${agent.title || id}`, model: agent.model, ...(agent.icon ? { icon: agent.icon } : {}) };
    }
}
