/**
 * The toolbar above every issues view: project picker, a status filter, the List·Board·Grid switch and "New issue"
 *
 * Links move the same canvas tab without a history step (`data-canvas-open="replace"`).
 * @param opts.view Which view is shown.
 * @param opts.project Issues key of the shown project; empty means all projects.
 * @param opts.projects Every project for the picker.
 * @param opts.count Line next to the picker, e.g. "8 open".
 * @param opts.host The view the toolbar sits on: "New issue" opens the form in its drawer.
 * @param opts.extra Markup placed before the switch.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Which view is shown. */
    view: "board" | "grid";
    /** Issues key of the shown project; empty means all projects. */
    project?: string;
    /** Every project for the picker. */
    projects: Array<{ key: string; title: string; description?: string | null }>;
    /** Line next to the picker, e.g. "8 open". */
    count: string;
    /** Markup placed before the switch. */
    extra?: string;
    /** The view the toolbar sits on: "New issue" opens the form in its drawer. */
    host?: { fn: string; params: Record<string, unknown> };
}): string {
    const esc = (text: unknown) => ctx.fns.procs.ui.escape({ text });
    const url = (fn: string, params: Record<string, unknown>) => ctx.fns.rpc.url({ fn, params });
    const link = (href: string, label: string, on: boolean) => `<a class="is-seg${on ? " is-seg-on" : ""}" href="${esc(href)}" data-canvas-open="replace">${label}</a>`;
    const current = opts.projects.find(p => p.key === opts.project);
    const boardProject = opts.project || opts.projects[0]?.key || "default";
    const picker = `<details class="is-menu"><summary class="is-picker">${opts.view === "grid" ? "Projects" : "Project"}: <b>${esc(current?.title ?? "All")}</b> ▾</summary><div class="is-menu-list">`
        + (opts.view === "grid" ? `<a href="${esc(url("issues.gridView", {}))}" data-canvas-open="replace">All projects</a>` : "")
        + opts.projects.map(p => `<a href="${esc(url(`issues.${opts.view}View`, { project: p.key }))}" data-canvas-open="replace"><span class="is-key">${esc(p.key)}</span> ${esc(p.title)}</a>`).join("")
        + `</div></details>`;
    const newHref = opts.host ? url(opts.host.fn, { ...opts.host.params, open: "new" }) : url("issues.editor", { project: boardProject });
    const newIssue = `<a class="is-new" href="${esc(newHref)}" data-canvas-open="${opts.host ? "replace" : "tab"}" title="New issue (C)" data-canvas-key="c">＋ New issue</a>`;
    return `<div class="is-toolbar">${picker}<span class="is-muted">${esc(opts.count)}</span><span class="is-grow"></span>${opts.extra ?? ""}`
        + `<span class="is-segs">${link(url("issues.boardView", { project: boardProject }), "Board", opts.view === "board")}${link(url("issues.gridView", opts.project ? { project: opts.project } : {}), "Grid", opts.view === "grid")}</span>`
        + newIssue + `</div>`
        + (current?.description ? `<div class="is-muted">${esc(current.description)}</div>` : "");
}
