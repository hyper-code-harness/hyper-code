// The Issues button of the Dock: the viewer's open issues as the badge; the popover lists All issues, My issues and
// the projects with their active counts, each a link to the filtered Issues screen. Two small queries per page.
export default {
    label: "Issues",
    zone: "top",
    order: 40,
    render: async (ctx: Context, session: Session | null) => {
        const viewer = await ctx.fns.auth.viewerId({}).catch(() => null);
        const [mine, projects] = await Promise.all([
            viewer ? ctx.fns.issues.list({ assignee: `user:${viewer}`, category: "open", limit: 500 }) : Promise.resolve([]),
            ctx.fns.issues.projects({}),
        ]);
        return { icon: "ph-bug", label: "Issues", badge: mine.length || null, popup: ctx.fns.issues.dockPopup({ projects, mine: mine.length }) };
    },
} satisfies types.dock.Item;
