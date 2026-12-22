// A side chat on the canvas: the hidden fork drawn as a compact chat in a frame beside its host chat.

export const hint = "a side chat beside this conversation — args `{ sideId }` (open new ones with side.start)";

async function sideOf(ctx: Context, sideId: string): Promise<any> {
    const side: any = sideId ? await ctx.fns.agent.getLive({ id: sideId, touch: false }) : null;
    if (!side?.scratchpad?.side) throw new Error(`canvas side.chat: ${sideId || "(empty)"} is not a side chat`);
    return side;
}

export default {
    icon: "chats-circle",
    live: true,
    async prepare(ctx: Context, opts: { agentId: string; args: Record<string, any> }) {
        const sideId = String(opts.args.sideId ?? "").trim();
        const side = await sideOf(ctx, sideId);
        if (String(side.scratchpad.side.hostId) !== opts.agentId) throw new Error(`canvas side.chat: ${sideId} belongs to another chat`);
        return { args: { sideId }, title: String(side.title || `Side: ${sideId}`).slice(0, 120) };
    },
    render(ctx: Context, opts: { agentId: string; item: types.canvas.Item }) {
        const esc = (text: string) => ctx.fns.w.escape({ text });
        const sideId = String(opts.item.args.sideId ?? "").trim();
        if (!sideId) return ctx.fns.w.empty({ icon: "warning", title: "Side chat unavailable", tone: "danger" });
        const src = `/agent/${encodeURIComponent(sideId)}?presentation=sidebar&layout=desktop`;
        return `<iframe src="${esc(src)}" title="${esc(`Side chat: ${opts.item.title || sideId}`)}" data-side-chat="${esc(sideId)}" style="width:100%;height:100%;border:0"></iframe>`;
    },
    describe(_ctx: Context, opts: { item: types.canvas.Item }) {
        return `side chat ${String(opts.item.args.sideId ?? "")} (${opts.item.title})`;
    },
} satisfies types.canvas.Kind;
