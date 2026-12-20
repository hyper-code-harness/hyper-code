// A side-chat canvas tab: embeds a hidden side-fork agent right beside its parent chat
// using Hyper's sidebar desktop presentation (`?presentation=sidebar&layout=desktop`).

export const hint = "a hidden side chat beside the current conversation — args `{ sideAgentId }`";

export default {
    icon: "chats-circle",
    live: true,
    async prepare(ctx: Context, opts: { agentId: string; args: Record<string, any> }) {
        const sideAgentId = String(opts.args.sideAgentId ?? "").trim();
        if (!sideAgentId) throw new Error("canvas agent.side: args.sideAgentId is required");
        const side = (ctx.state as any).agent?.[sideAgentId] ?? await ctx.fns.session.load({ id: sideAgentId });
        if (!side) throw new Error(`canvas agent.side: unknown agent ${sideAgentId}`);
        return {
            args: { sideAgentId },
            title: String(side.title || `Side: ${sideAgentId}`).slice(0, 120),
        };
    },
    render(ctx: Context, opts: { agentId: string; item: types.canvas.Item }) {
        const esc = (text: string) => ctx.fns.w.escape({ text });
        const sideAgentId = String(opts.item.args.sideAgentId ?? "").trim();
        if (!sideAgentId) return ctx.fns.w.empty({ icon: "warning", title: "Side chat unavailable", tone: "danger" });
        const src = `/agent/${encodeURIComponent(sideAgentId)}?presentation=sidebar&layout=desktop`;
        const title = `Side chat: ${opts.item.title || sideAgentId}`;
        return `<iframe src="${esc(src)}" title="${esc(title)}" data-side-chat-frame="${esc(sideAgentId)}"></iframe>`;
    },
    describe(_ctx: Context, opts: { item: types.canvas.Item }) {
        return `side chat ${String(opts.item.args.sideAgentId ?? "")} (${opts.item.title})`;
    },
} satisfies types.canvas.Kind;
