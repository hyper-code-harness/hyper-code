/**
 * The issue drawer at the right edge of a board or grid canvas tab: the issue view with a header and a close link
 *
 * Drawn by the host view when its `open` param names an issue; the close link (× or Esc) moves the tab back to the
 * host without `open`. Links inside open other issues in the same drawer.
 * With `key: "new"` it holds the New issue form, with `edit` the issue's edit form (both `issues.editor`).
 * @param opts.key Visible issue key such as `HYP-42`, or `new` for the New issue form.
 * @param opts.host The view the drawer sits on: its function and params, without `open`.
 * @param opts.edit Show the edit form instead of the issue.
 * @param opts.status Status a new issue starts in.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Visible issue key such as `HYP-42`, or `new` for the New issue form. */
    key: string;
    /** The view the drawer sits on: its function and params, without `open`. */
    host: { fn: string; params: Record<string, unknown> };
    /** Show the edit form instead of the issue. */
    edit?: boolean;
    /** Status a new issue starts in. */
    status?: string;
}): Promise<string> {
    const esc = (text: unknown) => ctx.fns.procs.ui.escape({ text });
    const url = (fn: string, params: Record<string, unknown>) => ctx.fns.rpc.url({ fn, params });
    const isNew = opts.key === "new";
    const projectParam = typeof opts.host.params.project === "string" ? opts.host.params.project : undefined;
    let body: string;
    let title = esc(opts.key);
    let author = "";
    let page = url("issues.issueView", { key: opts.key });
    try {
        if (isNew) {
            const project = await ctx.fns.issues.project({ project: projectParam });
            title = `${esc(project.title)} › New issue`;
            page = url("issues.editor", { project: project.key, ...(opts.status ? { status: opts.status } : {}) });
            body = await ctx.fns.issues.editor({ project: project.key, status: opts.status, host: opts.host });
        } else {
            const issue = await ctx.fns.issues.get({ key: opts.key });
            const project = await ctx.fns.issues.project({ project: issue.projectId });
            title = `${esc(project.title)} › <span class="is-key">${esc(issue.key)}</span>`;
            author = ctx.fns.issues.authorLink({ person: (await ctx.fns.issues.people({ refs: [issue.createdBy] }))[issue.createdBy], at: issue.createdAt });
            if (opts.edit) {
                page = url("issues.editor", { key: issue.key });
                body = await ctx.fns.issues.editor({ key: issue.key, host: opts.host });
            } else {
                body = await ctx.fns.issues.issueView({ key: issue.key, host: opts.host });
            }
        }
    } catch (e) {
        body = `<div class="is-empty">${esc((e as Error)?.message ?? e)}</div>`;
    }
    const close = esc(url(opts.host.fn, opts.host.params));
    const back = opts.edit && !isNew ? esc(url(opts.host.fn, { ...opts.host.params, open: opts.key })) : close;
    return `<a class="is-drawer-scrim" href="${close}" data-canvas-open="replace" aria-label="Close"></a>`
        + `<aside class="is-drawer" data-issue="${esc(opts.key)}">`
        + `<div class="is-drawer-head"><span class="is-drawer-title">${title}</span>${author}<span class="is-grow"></span>`
        + `<a class="is-icon-btn" href="${esc(page)}" data-canvas-open="tab" title="Open in its own tab">↗</a>`
        + `<a class="is-icon-btn" href="${back}" data-canvas-open="replace"${opts.edit || isNew ? "" : ' data-canvas-key="Escape"'} title="Close (Esc)">×</a></div>`
        + `<div class="is-drawer-body">${body}</div></aside>`;
}
