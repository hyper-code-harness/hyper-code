/**
 * Draws the popover of the Issues button in the Dock: All issues, My issues and every project, each with its count
 * of active (not closed, not archived) issues
 *
 * Every row opens the Issues screen already filtered: `/issues`, `/issues?assignee=me`, `/issues?project=<KEY>`.
 * @param opts.projects Projects with their open counts, as issues.projects returns them.
 * @param opts.mine Open issues assigned to the viewer.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Projects with their open counts, as issues.projects returns them. */
    projects: Array<{ key: string; title: string; open: number }>;
    /** Open issues assigned to the viewer. */
    mine: number;
}): string {
    const w = ctx.fns.w;
    const n = (v: number) => (v ? String(v) : "");
    const total = opts.projects.reduce((s, p) => s + (Number(p.open) || 0), 0);
    const top = w.listRow({ label: "All issues", icon: "list-bullets", hint: n(total), action: { href: "/issues" } })
        + w.listRow({ label: "My issues", icon: "user", hint: n(opts.mine), action: { href: "/issues?assignee=me" } });
    const projects = opts.projects.map(p => w.listRow({
        label: p.title, meta: p.key, icon: "folder-simple", hint: n(Number(p.open) || 0),
        action: { href: `/issues?project=${encodeURIComponent(p.key)}` },
    })).join("");
    return `<div class="is-dock">${top}<div class="is-dock-label">Projects</div>${projects}</div>`;
}
