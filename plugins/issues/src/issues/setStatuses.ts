/**
 * Replaces a project's statuses (board columns, in order), renaming issues along
 *
 * Each status has a category from the fixed set backlog, todo, started, review, done, canceled; at least one todo and
 * one done are required. A renamed status moves its issues (`rename: { "In Progress": "Doing" }`). Removing a status
 * that still has issues is an error unless a rename says where they go.
 * @param opts.project Issues key, Hyper project id or slug; omitted means the default project.
 * @param opts.statuses New statuses in board order.
 * @param opts.rename Old name → new name, for statuses renamed or merged.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Issues key, Hyper project id or slug; omitted means the default project. */
    project?: string;
    /** New statuses in board order. */
    statuses: types.issues.StatusDef[];
    /** Old name → new name, for statuses renamed or merged. */
    rename?: Record<string, string>;
}): Promise<types.issues.ProjectSettings> {
    const cats = ["backlog", "todo", "started", "review", "done", "canceled"];
    const statuses = (opts.statuses ?? []).map(s => ({ name: String(s.name ?? "").trim(), category: s.category }));
    if (statuses.some(s => !s.name || !cats.includes(s.category))) throw new Error(`issues.setStatuses: every status needs a name and a category (${cats.join(", ")})`);
    if (new Set(statuses.map(s => s.name)).size !== statuses.length) throw new Error("issues.setStatuses: status names must be unique");
    if (!statuses.some(s => s.category === "todo") || !statuses.some(s => s.category === "done")) throw new Error("issues.setStatuses: at least one todo and one done status are required");
    const rename = opts.rename ?? {};
    const names = new Set(statuses.map(s => s.name));
    for (const [from, to] of Object.entries(rename)) if (!names.has(to)) throw new Error(`issues.setStatuses: rename ${from} → ${to}: ${to} is not a new status`);
    const project = await ctx.fns.issues.project({ project: opts.project });
    await ctx.fns.procs.db.transaction({ fn: async () => {
        await ctx.fns.procs.db.select({ sql: "SELECT 1 FROM issues.project WHERE project_id = ? FOR UPDATE", params: [project.projectId] });
        for (const [from, to] of Object.entries(rename)) {
            const cat = statuses.find(s => s.name === to)!.category;
            await ctx.fns.procs.db.run({
                sql: `UPDATE issues.issue SET status = ?, updated_at = now(),
                             closed_at = ${cat === "done" || cat === "canceled" ? "COALESCE(closed_at, now())" : "NULL"}
                       WHERE project_id = ? AND status = ?`, params: [to, project.projectId, from],
            });
        }
        const orphans = await ctx.fns.procs.db.select({
            sql: "SELECT DISTINCT status FROM issues.issue WHERE project_id = ? AND status NOT IN (SELECT jsonb_array_elements_text(?::jsonb))",
            params: [project.projectId, JSON.stringify([...names])],
        }) as any[];
        if (orphans.length) throw new Error(`issues.setStatuses: issues still have removed statuses ${orphans.map(o => o.status).join(", ")} — add them to rename`);
        await ctx.fns.procs.db.run({ sql: "UPDATE issues.project SET statuses = ?::jsonb, updated_at = now() WHERE project_id = ?", params: [JSON.stringify(statuses), project.projectId] });
    } });
    ctx.fns.procs.events.refresh({ topic: "issues", reason: "statuses" });
    return await ctx.fns.issues.project({ project: project.projectId });
}
