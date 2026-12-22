// Chat panel card: the side chats of this conversation, each reopening on the canvas, and a new one.
export default {
    title: "Side chats",
    icon: "ph-chats-circle",
    order: 45,
    async render(ctx: Context, _session: Session | null, view: types.chat.RenderContext): Promise<types.chat.CardRow[] | null> {
        const hostId = String(view.agent.scratchpad?.side?.hostId ?? "") || String(view.agent.id);
        const sides = await ctx.fns.side.list({ agentId: hostId, limit: 7 });
        const rows: types.chat.CardRow[] = sides.slice(0, 6).map(side => ({
            icon: side.runState !== "idle" ? "ph-circle-notch" : "ph-chat-circle-dots",
            label: side.title || side.id,
            hint: side.runState !== "idle" ? side.runState : undefined,
            post: "/side/open",
            vals: { agentId: hostId, sideId: side.id },
        }));
        rows.push({ icon: "ph-plus", label: "New side chat", post: "/side/open", vals: { agentId: String(view.agent.id) } });
        return rows;
    },
} satisfies types.chat.Card;
