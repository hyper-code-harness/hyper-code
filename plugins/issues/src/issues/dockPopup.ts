/**
 * Draws the popover of the Issues button in the Dock: the viewer's open issues and links to the Issues screen
 *
 * Rows go to the Issues screen with the issue open in its drawer; issues being worked on first, then by priority.
 * @param opts.issues The viewer's open issues.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** The viewer's open issues. */
    issues: types.issues.Issue[];
}): string {
    const w = ctx.fns.w;
    const ico = ctx.fns.issues.icons({});
    const order = ["started", "review", "todo", "backlog"];
    const rows = [...opts.issues]
        .sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || (a.priority || 9) - (b.priority || 9))
        .slice(0, 12)
        .map(i => w.listRow({
            label: i.title, meta: i.key, lead: ico.status(i.category), hint: i.status,
            action: { href: `/issues?assignee=me&open=${encodeURIComponent(i.key)}` },
        })).join("");
    const head = `<div class="is-dock-head"><b>My issues</b><span class="is-muted">${opts.issues.length} open</span></div>`;
    const body = rows || w.empty({ title: "Nothing assigned to you", icon: "kanban" });
    const links = w.listRow({ label: "All issues", icon: "list-bullets", action: { href: "/issues" } })
        + w.listRow({ label: "Board", icon: "kanban", action: { href: "/issues?view=board" } });
    return `<div class="is-dock">${head}${body}<hr class="is-dock-sep">${links}</div>`;
}
