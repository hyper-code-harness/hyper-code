// Chat header badge: run state (idle, running 12s, error, parked) — a live region that the
// agent's event stream refreshes.
export default {
    order: 30,
    async render(ctx: Context, _session: Session | null, view: types.chat.RenderContext): Promise<string> {
        return await ctx.fns.agent.renderStatusBar({ agentId: view.agent.id });
    },
} satisfies types.chat.Badge;
