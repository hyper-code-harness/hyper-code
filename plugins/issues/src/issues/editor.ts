/**
 * The issue form — create a new issue or edit one: title, description, status, priority, assignees (search as you
 * type), labels, due date and attached files
 *
 * One form for every place: a canvas tab of its own (`/rpc/issues.editor?{"key":"HYP-42"}`, or
 * `{"project":"HYP","status":"Todo"}` for a new one), and the drawer of the board and grid (`open: "new"` or
 * `open: "HYP-42", edit: true`). Saving posts to /issues/save; then the tab moves to the issue.
 * Reads the issue and the people, builds the model and draws it with `issues.editorDraw`.
 * @view
 * @param opts.key Issue to edit; omitted means a new issue.
 * @param opts.project Project of a new issue; omitted means the default project.
 * @param opts.status Status a new issue starts in; omitted means the project's first todo status.
 * @param opts.host Drawn inside the drawer of this view (`issues.drawer`): save and cancel go back to it.
 * @param opts.onlyModel Return the model instead of drawing it.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Issue to edit; omitted means a new issue. */
    key?: string;
    /** Project of a new issue; omitted means the default project. */
    project?: string;
    /** Status a new issue starts in; omitted means the project's first todo status. */
    status?: string;
    /** Drawn inside the drawer of this view (`issues.drawer`): save and cancel go back to it. */
    host?: { fn: string; params: Record<string, unknown> };
    /** Return the model instead of drawing it. */
    onlyModel?: boolean;
} = {}): Promise<any> {
    const url = (fn: string, params: Record<string, unknown>) => ctx.fns.rpc.url({ fn, params });
    const issue = opts.key ? await ctx.fns.issues.get({ key: opts.key }) : null;
    const project = await ctx.fns.issues.project({ project: issue?.projectId ?? opts.project });
    const status = issue?.status
        ?? (opts.status && project.statuses.some(s => s.name === opts.status) ? opts.status : project.statuses.find(s => s.category === "todo")?.name ?? project.statuses[0]!.name);
    const people = await ctx.fns.issues.people({ refs: issue?.assignees ?? [] });
    const knownLabels = (await ctx.fns.procs.db.select({
        sql: "SELECT DISTINCT unnest(labels) AS l FROM issues.issue WHERE project_id = ? ORDER BY 1 LIMIT 200", params: [project.projectId],
    }) as any[]).map(r => String(r.l));
    const files = issue ? await ctx.fns.issues.attachments({ key: issue.key }) : [];
    const cancel = opts.host
        ? url(opts.host.fn, issue ? { ...opts.host.params, open: issue.key } : opts.host.params)
        : issue ? url("issues.issueView", { key: issue.key }) : url("issues.boardView", { project: project.key });
    const model = {
        mode: (issue ? "edit" : "new") as "edit" | "new",
        formId: `is-editor-${issue?.key ?? `new-${project.key}`}`,
        key: issue?.key ?? null,
        project: { key: project.key, title: project.title },
        title: issue?.title ?? "",
        body: issue?.body ?? "",
        statuses: project.statuses.map(s => ({ name: s.name, category: s.category })),
        status,
        priority: issue?.priority ?? 0,
        assignees: (issue?.assignees ?? []).map(r => people[r]!).filter(Boolean),
        labels: issue?.labels ?? [],
        knownLabels,
        due: issue?.dueAt ? new Date(issue.dueAt).toISOString().slice(0, 10) : "",
        files: files.map(f => ({ name: f.name, size: f.size, href: f.href, raw: f.raw, image: f.image })),
        host: opts.host ? JSON.stringify(opts.host) : "",
        inDrawer: !!opts.host,
        cancelHref: cancel,
        optionsUrl: "/issues/people",
    };
    if (opts.onlyModel) return model;
    return ctx.fns.issues.editorDraw(model);
}
