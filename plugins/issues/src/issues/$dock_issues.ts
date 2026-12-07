// The Issues button of the Dock: open issues assigned to the viewer as the badge, a popover with them and links to
// the Issues screen. A cached-size read (one query); redrawn with the Dock on every page.
export default {
    label: "Issues",
    zone: "top",
    order: 40,
    render: async (ctx: Context, session: Session | null) => {
        const viewer = await ctx.fns.auth.viewerId({}).catch(() => null);
        const mine = viewer ? await ctx.fns.issues.list({ assignee: `user:${viewer}`, category: "open", limit: 50 }) : [];
        return { icon: "ph-kanban", label: "Issues", badge: mine.length || null, popup: await ctx.fns.issues.dockPopup({ issues: mine }) };
    },
} satisfies types.dock.Item;
