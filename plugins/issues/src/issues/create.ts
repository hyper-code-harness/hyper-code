/**
 * Creates an issue and returns it with its visible key (`HYP-42`)
 *
 * The number is taken from the project counter in the same transaction. Without a project the issue goes to the
 * default project; without a status it gets the first `todo` status. Assigned agents are told about the issue in
 * their chat after the commit.
 * @param opts.project Issues key, Hyper project id or slug; omitted means the default project.
 * @param opts.title Short title.
 * @param opts.body Markdown description.
 * @param opts.status Status name from the project; defaults to the first status of category todo.
 * @param opts.priority 0 none, 1 urgent, 2 high, 3 medium, 4 low. @default 0
 * @param opts.labels Label names.
 * @param opts.assignees People and agents as `user:<id>` / `agent:<id>`.
 * @param opts.due Deadline, ISO date or date-time.
 * @param opts.parent Key of the parent issue in the same project.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Issues key, Hyper project id or slug; omitted means the default project. */
    project?: string;
    /** Short title. */
    title: string;
    /** Markdown description. */
    body?: string;
    /** Status name from the project; defaults to the first status of category todo. */
    status?: string;
    /** 0 none, 1 urgent, 2 high, 3 medium, 4 low. @default 0 */
    priority?: number;
    /** Label names. */
    labels?: string[];
    /** People and agents as `user:<id>` / `agent:<id>`. */
    assignees?: string[];
    /** Deadline, ISO date or date-time. */
    due?: string;
    /** Key of the parent issue in the same project. */
    parent?: string;
}): Promise<types.issues.Issue> {
    const title = String(opts.title ?? "").trim();
    if (!title) throw new Error("issues.create: title is required");
    const project = await ctx.fns.issues.project({ project: opts.project });
    const status = opts.status ?? project.statuses.find((s: types.issues.StatusDef) => s.category === "todo")?.name ?? project.statuses[0]!.name;
    const category = project.statuses.find((s: types.issues.StatusDef) => s.name === status)?.category;
    if (!category) throw new Error(`issues.create: unknown status ${status} — one of ${project.statuses.map((s: types.issues.StatusDef) => s.name).join(", ")}`);
    const priority = Math.floor(opts.priority ?? 0);
    if (!(priority >= 0 && priority <= 4)) throw new Error("issues.create: priority must be 0..4");
    const labels = [...new Set((opts.labels ?? []).map(l => String(l).trim()).filter(Boolean))];
    const assignees: Array<{ type: "user" | "agent"; id: string }> = [];
    for (const ref of opts.assignees ?? []) assignees.push(await ctx.fns.issues.parseRef({ ref }));
    let parentId: number | null = null;
    if (opts.parent) {
        const parent = await ctx.fns.issues.find({ key: opts.parent });
        if (parent.projectId !== project.projectId) throw new Error("issues.create: parent must be in the same project");
        parentId = parent.id;
    }
    const actor = await ctx.fns.issues.actor({});
    const batchId = crypto.randomUUID();
    const closed = category === "done" || category === "canceled";

    const id = (await ctx.fns.procs.db.transaction({ fn: async () => {
        const [counter] = await ctx.fns.procs.db.select({
            sql: `INSERT INTO issues.counter (project_id, last_number) VALUES (?, 1)
                  ON CONFLICT (project_id) DO UPDATE SET last_number = issues.counter.last_number + 1, updated_at = now()
                  RETURNING last_number`, params: [project.projectId],
        }) as any[];
        const [row] = await ctx.fns.procs.db.select({
            sql: `INSERT INTO issues.issue (project_id, number, title, body, status, priority, labels, parent_id, due_at,
                                            created_by_type, created_by_id, closed_at)
                  VALUES (?, ?, ?, ?, ?, ?, ARRAY(SELECT jsonb_array_elements_text(?::jsonb)), ?, ?::timestamptz, ?, ?, ${closed ? "now()" : "NULL"}) RETURNING id::int AS id`,
            params: [project.projectId, counter.last_number, title, String(opts.body ?? ""), status, priority, JSON.stringify(labels),
                parentId, opts.due ?? null, actor.type, actor.id],
        }) as any[];
        await ctx.fns.procs.db.run({
            sql: `INSERT INTO issues.issue_order (issue_id, project_id, position)
                  SELECT ?, ?, COALESCE(MAX(position), 0) + 1024 FROM issues.issue_order WHERE project_id = ?`,
            params: [row.id, project.projectId, project.projectId],
        });
        for (const a of assignees) await ctx.fns.procs.db.run({
            sql: "INSERT INTO issues.issue_assignee (issue_id, assignee_type, assignee_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
            params: [row.id, a.type, a.id],
        });
        await ctx.fns.issues.record({ issueId: row.id, batchId, actor, events: [
            { kind: "created", data: { status } },
            ...assignees.map(a => ({ kind: "assignee.add", data: { who: `${a.type}:${a.id}` } })),
        ] });
        return row.id as number;
    } })) as number;

    await ctx.fns.issues.notify({ issueId: id, batchId });
    ctx.fns.procs.events.refresh({ topic: "issues", reason: "create" });
    return (await ctx.fns.issues.select({ where: "i.id = ?", params: [id] }))[0]!;
}
