// Panel card: hidden side chats branched from this conversation, each reopening in the canvas.
export default {
    title: "Side chats",
    icon: "ph-chats-circle",
    order: 45,
    async render(ctx: Context, _session: Session | null, view: types.chat.RenderContext): Promise<types.chat.CardRow[] | null> {
        const id = String(view.agent.id);
        const sides = await Promise.resolve(ctx.fns.agent.sides({ agentId: id })).catch(() => [] as Array<{ id: string; title: string; runState: string }>);
        if (!sides.length) return null;
        const post = `/agent/${encodeURIComponent(id)}/side`;
        const rows: types.chat.CardRow[] = sides.slice(0, 6).map(side => ({
            icon: side.runState && side.runState !== "idle" ? "ph-circle-notch" : "ph-chat-circle-dots",
            label: side.title || side.id,
            hint: side.runState && side.runState !== "idle" ? side.runState : "canvas",
            post,
            vals: { sideId: side.id },
        }));
        if (sides.length > 6) {
            rows.push({ icon: "ph-dots-three", label: `${sides.length - 6} more` });
        }
        rows.push({ icon: "ph-plus", label: "New side chat", post, vals: { open: "1" } });
        return rows;
    },
} satisfies types.chat.Card;
