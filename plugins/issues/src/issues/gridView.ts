/**
 * Shows issues as a Linear-style list across projects: groups by status or project, rows with priority, key, status, title, labels, assignees, date
 *
 * Without a project it lists every project at once. Columns sort by a click; a row opens the issue in a new
 * canvas tab. Opens at `/rpc/issues.gridView` (beside the chat or as a page) and refreshes itself on every change.
 * @view
 * @live issues
 * @param opts.project Issues key to narrow to one project; omitted shows all projects.
 * @param opts.category Status category, or `open` (default) for everything not closed, `all` for everything.
 * @param opts.assignee `user:<id>` or `agent:<id>`.
 * @param opts.q Text in title or body.
 * @param opts.sort Column to sort by: priority, key, title, status, project, due, updated. @default "priority"
 * @param opts.group Rows grouped by: status (default), project, none.
 * @param opts.open Key of the issue shown in the drawer at the right edge of the tab, or `new` for the New issue form.
 * @param opts.edit The drawer shows the edit form of the `open` issue.
 * @param opts.status Status the New issue form starts in (with `open: "new"`).
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Issues key to narrow to one project; omitted shows all projects. */
    project?: string;
    /** Status category, or `open` (default) for everything not closed, `all` for everything. */
    category?: string;
    /** `user:<id>` or `agent:<id>`. */
    assignee?: string;
    /** Text in title or body. */
    q?: string;
    /** Column to sort by: priority, key, title, status, project, due, updated. @default "priority" */
    sort?: string;
    /** Rows grouped by: status (default), project, none. */
    group?: string;
    /** Key of the issue shown in the drawer at the right edge of the tab, or `new` for the New issue form. */
    open?: string;
    /** The drawer shows the edit form of the `open` issue. */
    edit?: boolean;
    /** Status the New issue form starts in (with `open: "new"`). */
    status?: string;
} = {}): Promise<string> {
    const ico = ctx.fns.issues.icons({});
    const { esc } = ico;
    const project = opts.project ? await ctx.fns.issues.project({ project: opts.project }) : undefined;
    const projects = await ctx.fns.issues.projects({});
    const category = opts.category ?? "open";
    const rows = await ctx.fns.issues.list({ project: project?.projectId, category: category === "all" ? undefined : category, assignee: opts.assignee, q: opts.q, limit: 1000 });
    const people = await ctx.fns.issues.people({ refs: rows.flatMap(i => i.assignees) });
    const byProject = Object.fromEntries(projects.map(p => [p.projectId, p]));
    const order = ["started", "review", "todo", "backlog", "done", "canceled"];
    const sort = opts.sort ?? "priority";
    const keyOf: Record<string, (i: types.issues.Issue) => string | number> = {
        priority: i => i.priority || 9, key: i => i.key, title: i => i.title.toLowerCase(), project: i => byProject[i.projectId]?.title ?? "",
        status: i => order.indexOf(i.category), due: i => i.dueAt ? new Date(i.dueAt).getTime() : Infinity, updated: i => -new Date(i.updatedAt).getTime(),
    };
    const k = keyOf[sort] ?? keyOf.priority!;
    rows.sort((a, b) => { const x = k(a), y = k(b); return x < y ? -1 : x > y ? 1 : b.id - a.id; });
    const here = (patch: Record<string, unknown>) => {
        const { open: _open, edit: _edit, status: _status, ...rest } = opts;
        const p: Record<string, unknown> = { ...rest, ...patch };
        for (const key of Object.keys(p)) if (p[key] === undefined || p[key] === "") delete p[key];
        return ctx.fns.rpc.url({ fn: "issues.gridView", params: p });
    };
    const logo = (p: any) => `<span class="li-logo li-logo-sm" style="background:${["#5e6ad2", "#26b5ce", "#4cb782", "#f2994a", "#eb5757"][projects.indexOf(p) % 5]}">${esc((p?.title ?? "?")[0])}</span>`;
    const now = Date.now();
    const hostParams = Object.fromEntries(Object.entries(opts).filter(([k, v]) => !["open", "edit", "status"].includes(k) && v !== undefined && v !== ""));
    const host = { fn: "issues.gridView", params: hostParams };
    const group = opts.group ?? "status";
    const row = (i: types.issues.Issue) => {
        const p = byProject[i.projectId];
        const who = i.assignees.map(a => people[a]).filter(Boolean) as types.issues.Person[];
        const overdue = i.dueAt && !i.closedAt && new Date(i.dueAt).getTime() < now;
        return `<div class="is-lrow is-open-row${i.key === opts.open ? " is-current" : ""}"${group === "status" ? ` draggable="true" data-key="${esc(i.key)}"` : ""}>`
            + `<span class="is-lprio" title="${esc(ico.priorities[i.priority])}">${ico.priority(i.priority)}</span>`
            + `<span class="is-key">${esc(i.key)}</span>`
            + `<span title="${esc(i.status)}">${ico.status(i.category)}</span>`
            + `<a class="is-row-link is-ltitle" ${ctx.fns.issues.opener({ key: i.key, host })}>${esc(i.title)}</a>`
            + (who.some(w => w.kind === "agent" && w.running) ? ctx.fns.w.spinner({ size: 12 }) : "")
            + `<span class="is-grow"></span>`
            + i.labels.map(l => `<span class="is-label">${esc(l)}</span>`).join("")
            + (group !== "project" && !opts.project ? `<span class="is-lproj">${logo(p)}${esc(p?.title ?? i.projectId)}</span>` : "")
            + (i.dueAt ? `<span class="is-ldue${overdue ? " is-overdue" : ""}">${esc(new Date(i.dueAt).toLocaleDateString("en-US", { month: "short", day: "numeric" }))}</span>` : "")
            + `<span class="is-lfaces">${who.length ? who.map(w => ico.actor(w)).join("") : ico.actor(null)}</span>`
            + `<span class="is-ldate">${esc(new Date(i.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" }))}</span></div>`;
    };
    // Linear's list: one group per status (or project), header with icon, name, count and "+".
    const statusNames = [...new Set(rows.map(r => r.status))];
    const groups: Array<{ id: string; head: string; items: types.issues.Issue[]; add?: Record<string, unknown> }> = group === "project"
        ? projects.filter(p => rows.some(r => r.projectId === p.projectId)).map(p => ({ id: p.key, head: `${logo(p)}<b>${esc(p.title)}</b>`, items: rows.filter(r => r.projectId === p.projectId), add: { ...hostParams, project: p.key, open: "new" } }))
        : group === "none" ? [{ id: "all", head: "", items: rows }]
        : order.flatMap(cat => statusNames.filter(n => rows.find(r => r.status === n)?.category === cat))
            .map(n => { const items = rows.filter(r => r.status === n); return { id: n, head: `${ico.status(items[0]!.category)}<b>${esc(n)}</b>`, items, add: opts.project ? { ...hostParams, open: "new", status: n } : undefined }; });
    const body = groups.map(g => `<div class="is-lsec"${group === "status" ? ` data-status="${esc(g.id)}"` : ""}>` + (g.head ? `<div class="is-lgroup">${g.head}<span class="is-muted">${g.items.length}</span><span class="is-grow"></span>`
            + (g.add ? `<a class="is-col-add" href="${esc(ctx.fns.rpc.url({ fn: "issues.gridView", params: g.add }))}" data-canvas-open="replace" title="New issue">＋</a>` : "") + `</div>` : "")
        + g.items.map(row).join("") + `</div>`).join("");
    const tabs: Array<[string, string]> = [["open", "Active"], ["backlog", "Backlog"], ["all", "All issues"]];
    const tab = (id: string, label: string) => `<a class="is-tab${category === id ? " is-tab-on" : ""}" href="${esc(here({ category: id === "open" ? undefined : id }))}" data-canvas-open="replace">${label}</a>`;
    const views = `<span class="is-tabs">${tabs.map(([id, l]) => tab(id, l)).join("")}</span>`;
    const opt = (label: string, cur: string, items: Array<[string, string]>, key: string) => `<details class="is-menu is-menu-right"><summary class="is-chip">${label}: ${esc(items.find(c => c[0] === cur)?.[1] ?? cur)} ▾</summary><div class="is-menu-list">`
        + items.map(([id, l]) => `<a href="${esc(here({ [key]: id }))}" data-canvas-open="replace">${l}</a>`).join("") + `</div></details>`;
    const display = opt("Group", group, [["status", "Status"], ["project", "Project"], ["none", "No grouping"]], "group")
        + opt("Order", sort, [["priority", "Priority"], ["updated", "Updated"], ["key", "ID"], ["title", "Title"], ["due", "Due"]], "sort");
    // Enter in the search box opens this view with `q` (issues/form.js swaps __Q__ for the typed text).
    const search = `<input class="is-search" type="search" placeholder="Search…" aria-label="Search issues" value="${esc(opts.q ?? "")}" data-search-url="${esc(here({ q: "__Q__" }))}">`;
    const shown = new Set(rows.map(r => r.projectId)).size;
    const drawer = opts.open ? await ctx.fns.issues.drawer({ key: opts.open, host, edit: !!opts.edit, status: opts.status }) : "";
    return `<div class="is-view${drawer ? " is-has-drawer" : ""}">`
        + ctx.fns.issues.toolbar({ view: "grid", host, project: project?.key, projects, count: `${rows.length} issues · ${shown} ${shown === 1 ? "project" : "projects"}`, extra: search })
        + `<div class="is-toolbar is-subbar">${views}<span class="is-grow"></span>${display}</div>`
        + (rows.length ? `<div class="is-list" data-move-url="/issues/move">${body}</div>` : `<div class="is-empty">No issues here yet.</div>`)
        + drawer + `</div>` + ctx.fns.ui.script({ target: "issues.board" }) + ctx.fns.ui.script({ target: "issues.form" });
}
