/**
 * Shows a project's issues as a Linear-style board: a column per status, priority or assignee, cards in board order, drag to move
 *
 * Opens in a canvas tab beside the chat (`/rpc/issues.boardView?{"project":"HYP"}`) and as a page. A card opens the
 * issue in a drawer at the right edge of the same tab (`open` param); "+" in a column header opens the New issue form with that status; dragging
 * a card posts to /issues/move with the column's field (status, priority or assignee). "Columns" in the toolbar picks the field.
 * Refreshes itself on every issues change.
 * @view
 * @live issues
 * @param opts.project Issues key, Hyper project id or slug; omitted means the default project.
 * @param opts.open Key of the issue shown in the drawer at the right edge of the tab, or `new` for the New issue form.
 * @param opts.edit The drawer shows the edit form of the `open` issue.
 * @param opts.status Status the New issue form starts in (with `open: "new"`).
 * @param opts.group Field the columns are built from: `status`, `priority` or `assignee`. @default status
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Issues key, Hyper project id or slug; omitted means the default project. */
    project?: string;
    /** Key of the issue shown in the drawer at the right edge of the tab, or `new` for the New issue form. */
    open?: string;
    /** The drawer shows the edit form of the `open` issue. */
    edit?: boolean;
    /** Status the New issue form starts in (with `open: "new"`). */
    status?: string;
    /** Field the columns are built from: `status`, `priority` or `assignee`. @default status */
    group?: "status" | "priority" | "assignee";
} = {}): Promise<string> {
    const ico = ctx.fns.issues.icons({});
    const { esc } = ico;
    const project = await ctx.fns.issues.project({ project: opts.project });
    const projects = await ctx.fns.issues.projects({});
    const group = opts.group === "priority" || opts.group === "assignee" ? opts.group : "status";
    const host = { fn: "issues.boardView", params: group === "status" ? { project: project.key } : { project: project.key, group } };
    const issues = await ctx.fns.issues.list({ project: project.projectId, limit: 1000 });
    const people = await ctx.fns.issues.people({ refs: issues.flatMap(i => i.assignees) });
    const comments = new Map((await ctx.fns.procs.db.select({
        sql: "SELECT issue_id::int AS id, count(*)::int AS n FROM issues.comment WHERE deleted_at IS NULL AND issue_id IN (SELECT jsonb_array_elements_text(?::jsonb)::bigint) GROUP BY 1",
        params: [JSON.stringify(issues.map(i => i.id))],
    }) as any[]).map(r => [r.id, r.n]));
    const card = (i: types.issues.Issue) => {
        const who = i.assignees.map(a => people[a]).filter(Boolean) as types.issues.Person[];
        const running = who.some(p => p.kind === "agent" && p.running);
        return `<a class="is-card${i.key === opts.open ? " is-current" : ""}" draggable="true" data-key="${esc(i.key)}" ${ctx.fns.issues.opener({ key: i.key, host })}>`
            + `<div class="is-card-top"><span class="is-key">${esc(i.key)}</span><span class="is-faces">${who.length ? who.map(p => ico.actor(p)).join("") : ico.actor(null)}</span></div>`
            + `<div class="is-card-title">${esc(i.title)}</div>`
            + `<div class="is-card-foot"><span class="is-labels">${ico.priority(i.priority)}${i.labels.map(l => `<span class="is-label">${esc(l)}</span>`).join("")}</span>`
            + (running ? `<span class="is-running">${ctx.fns.w.spinner({ size: 12 })}working</span>` : comments.get(i.id) ? `<span class="is-muted">💬 ${comments.get(i.id)}</span>` : "")
            + `</div></a>`;
    };
    // A column is a value of the grouping field; the card dropped into it gets that value (issues.move).
    type Col = { value: string; head: string; cards: types.issues.Issue[]; add?: string };
    const shown = issues.filter(i => i.category !== "canceled");
    const cols: Col[] = group === "priority"
        ? [1, 2, 3, 4, 0].map(p => ({ value: String(p), head: `${ico.priority(p)}<b>${esc(ico.priorities[p])}</b>`, cards: shown.filter(i => i.priority === p) }))
        : group === "assignee"
        ? [...[...new Set(shown.flatMap(i => i.assignees))].map(ref => people[ref]).filter(Boolean)
            .sort((a, b) => Number(a!.kind === "agent") - Number(b!.kind === "agent") || a!.name.localeCompare(b!.name))
            .map(p => ({ value: p!.ref, head: `${ico.actor(p!)}<b>${esc(p!.name)}</b>`, cards: shown.filter(i => i.assignees.includes(p!.ref)) })),
            { value: "none", head: `${ico.actor(null)}<b>No assignee</b>`, cards: shown.filter(i => !i.assignees.length) }]
        : project.statuses.filter(s => s.category !== "canceled").map(s => ({
            value: s.name, head: `${ico.status(s.category)}<b>${esc(s.name)}</b>`, cards: issues.filter(i => i.status === s.name),
            add: ctx.fns.rpc.url({ fn: host.fn, params: { ...host.params, open: "new", status: s.name } }),
        }));
    const columns = cols.map(c => `<section class="is-column" data-field="${group}" data-value="${esc(c.value)}"${group === "status" ? ` data-status="${esc(c.value)}"` : ""}>`
        + `<div class="is-col-head">${c.head}<span class="is-muted">${c.cards.length}</span><span class="is-grow"></span>`
        + (c.add ? `<a class="is-col-add" title="New issue here" href="${esc(c.add)}" data-canvas-open="replace">＋</a>` : "") + `</div>`
        + `<div class="is-col-cards">${c.cards.map(card).join("") || `<div class="is-col-empty">No issues</div>`}</div></section>`).join("");
    const here = (g: string) => ctx.fns.rpc.url({ fn: "issues.boardView", params: g === "status" ? { project: project.key } : { project: project.key, group: g } });
    const names: Record<string, string> = { status: "Status", priority: "Priority", assignee: "Assignee" };
    const groupMenu = `<details class="is-menu is-menu-right"><summary class="is-chip">Columns: ${names[group]} ▾</summary><div class="is-menu-list">`
        + Object.entries(names).map(([g, l]) => `<a href="${esc(here(g))}" data-canvas-open="replace">${l}</a>`).join("") + `</div></details>`;
    const open = issues.filter(i => !i.closedAt).length;
    const drawer = opts.open ? await ctx.fns.issues.drawer({ key: opts.open, host, edit: !!opts.edit, status: opts.status }) : "";
    return `<div class="is-view${drawer ? " is-has-drawer" : ""}" data-project="${esc(project.key)}">`
        + ctx.fns.issues.toolbar({ view: "board", host, project: project.key, projects, count: `${project.key} · ${open} open`, extra: groupMenu })
        + `<div class="is-board" data-move-url="/issues/move">${columns}</div>${drawer}</div>`
        + ctx.fns.ui.script({ target: "issues.board" }) + ctx.fns.ui.script({ target: "issues.form" });
}
