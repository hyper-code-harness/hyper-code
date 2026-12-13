/**
 * Saves the issue form: creates the issue, or changes an existing one to exactly what the form shows
 *
 * For an edit, assignees and labels are diffed against the issue (added and removed), the rest is set as given;
 * removed files are deleted and new files attached. A status the project does not have falls back to its default.
 * @param opts.key Issue to change; omitted creates a new one.
 * @param opts.project Project of a new issue (issues key, Hyper project id or slug).
 * @param opts.title Title.
 * @param opts.body Markdown description.
 * @param opts.status Status name.
 * @param opts.priority 0 none, 1 urgent, 2 high, 3 medium, 4 low.
 * @param opts.assignees The whole assignee list, `user:<id>` / `agent:<id>`.
 * @param opts.labels The whole label list.
 * @param opts.due ISO date, or empty for none.
 * @param opts.files Files to attach.
 * @param opts.removeFiles Attached file names to delete.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Issue to change; omitted creates a new one. */
    key?: string;
    /** Project of a new issue (issues key, Hyper project id or slug). */
    project?: string;
    /** Title. */
    title: string;
    /** Markdown description. */
    body?: string;
    /** Status name. */
    status?: string;
    /** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
    priority?: number;
    /** The whole assignee list, `user:<id>` / `agent:<id>`. */
    assignees?: string[];
    /** The whole label list. */
    labels?: string[];
    /** ISO date, or empty for none. */
    due?: string;
    /** Files to attach. */
    files?: File[];
    /** Attached file names to delete. */
    removeFiles?: string[];
}): Promise<types.issues.Issue> {
    const title = String(opts.title ?? "").trim();
    if (!title) throw new Error("issues.save: title is required");
    const uniq = (xs: string[] | undefined) => [...new Set((xs ?? []).map(s => String(s).trim()).filter(Boolean))];
    const assignees = uniq(opts.assignees), labels = uniq(opts.labels);
    let key: string;
    if (opts.key) {
        const cur = await ctx.fns.issues.get({ key: opts.key });
        const project = await ctx.fns.issues.project({ project: cur.projectId });
        const status = opts.status && project.statuses.some(s => s.name === opts.status) ? opts.status : undefined;
        await ctx.fns.issues.update({
            key: cur.key, title, body: String(opts.body ?? ""), status,
            priority: opts.priority === undefined ? undefined : Number(opts.priority),
            due: opts.due ? opts.due : null,
            addLabels: labels.filter(l => !cur.labels.includes(l)), removeLabels: cur.labels.filter(l => !labels.includes(l)),
            addAssignees: assignees.filter(a => !cur.assignees.includes(a)), removeAssignees: cur.assignees.filter(a => !assignees.includes(a)),
        });
        key = cur.key;
    } else {
        const project = await ctx.fns.issues.project({ project: opts.project || undefined });
        const status = opts.status && project.statuses.some(s => s.name === opts.status) ? opts.status : undefined;
        key = (await ctx.fns.issues.create({
            project: project.projectId, title, body: String(opts.body ?? ""), status, priority: Number(opts.priority ?? 0),
            labels, assignees, due: opts.due || undefined,
        })).key;
    }
    if (opts.removeFiles?.length) await ctx.fns.issues.detach({ key, names: opts.removeFiles });
    if (opts.files?.length) await ctx.fns.issues.attach({ key, files: opts.files });
    return (await ctx.fns.issues.select({ where: "issues.issue_key(p.key, p.legacy_hyp_through, i.number) = ?", params: [key] }))[0]!;
}
