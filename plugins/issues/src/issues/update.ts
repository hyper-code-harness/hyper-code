/**
 * Changes an issue; every changed fact goes to history as one batch and assigned agents are told
 *
 * Runs in one transaction with the issue row locked, so a person and an agent editing at once do not overwrite each
 * other: labels and assignees change by add/remove, not by replacing the list. A field that is omitted is kept;
 * `due: null`, `parent: null` and `milestone: null` clear it. Moving into a done/canceled status sets closed_at,
 * moving out clears it.
 * @param opts.key Visible issue key such as `HYP-42`.
 * @param opts.title New title.
 * @param opts.body New Markdown description.
 * @param opts.status New status name from the project.
 * @param opts.priority 0 none, 1 urgent, 2 high, 3 medium, 4 low.
 * @param opts.due Deadline (ISO), or null to clear.
 * @param opts.parent Parent issue key in the same project, or null to clear.
 * @param opts.milestone Milestone id, or null to clear.
 * @param opts.addLabels Labels to add.
 * @param opts.removeLabels Labels to remove.
 * @param opts.addAssignees People and agents to add, `user:<id>` / `agent:<id>`.
 * @param opts.removeAssignees People and agents to remove.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Visible issue key such as `HYP-42`. */
    key: string;
    /** New title. */
    title?: string;
    /** New Markdown description. */
    body?: string;
    /** New status name from the project. */
    status?: string;
    /** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
    priority?: number;
    /** Deadline (ISO), or null to clear. */
    due?: string | null;
    /** Parent issue key in the same project, or null to clear. */
    parent?: string | null;
    /** Milestone id, or null to clear. */
    milestone?: number | null;
    /** Labels to add. */
    addLabels?: string[];
    /** Labels to remove. */
    removeLabels?: string[];
    /** People and agents to add, `user:<id>` / `agent:<id>`. */
    addAssignees?: string[];
    /** People and agents to remove. */
    removeAssignees?: string[];
}): Promise<types.issues.Issue> {
    const db = ctx.fns.procs.db;
    const ref = await ctx.fns.issues.find({ key: opts.key });
    const actor = await ctx.fns.issues.actor({});
    const batchId = crypto.randomUUID();
    const add: Array<{ type: "user" | "agent"; id: string }> = []; for (const r of opts.addAssignees ?? []) add.push(await ctx.fns.issues.parseRef({ ref: r }));
    const remove = (opts.removeAssignees ?? []).map(r => { const m = /^(user|agent):(.+)$/.exec(String(r).trim()); if (!m) throw new Error(`issues.update: write user:<id> or agent:<id>, got ${r}`); return { type: m[1]!, id: m[2]! }; });
    let parentId: number | null | undefined = undefined;
    if (opts.parent === null) parentId = null;
    else if (opts.parent !== undefined) {
        const parent = await ctx.fns.issues.find({ key: opts.parent });
        if (parent.projectId !== ref.projectId) throw new Error("issues.update: parent must be in the same project");
        const cycle = await db.select({
            sql: `WITH RECURSIVE up(id, parent_id) AS (SELECT id, parent_id FROM issues.issue WHERE id = ?
                  UNION SELECT i.id, i.parent_id FROM issues.issue i JOIN up ON i.id = up.parent_id)
                  SELECT 1 FROM up WHERE id = ?`, params: [parent.id, ref.id],
        });
        if (cycle.length) throw new Error("issues.update: parent would make a cycle");
        parentId = parent.id;
    }

    await db.transaction({ fn: async () => {
        const [cur] = await db.select({ sql: "SELECT * FROM issues.issue WHERE id = ? FOR UPDATE", params: [ref.id] }) as any[];
        const sets: string[] = [], params: unknown[] = [], events: Array<{ kind: string; data?: Record<string, unknown> }> = [];
        const set = (col: string, value: unknown, cast = "") => { sets.push(`${col} = ?${cast}`); params.push(value); };
        if (opts.title !== undefined && opts.title.trim() && opts.title.trim() !== cur.title) {
            set("title", opts.title.trim()); events.push({ kind: "title", data: { from: cur.title, to: opts.title.trim() } });
        }
        if (opts.body !== undefined && opts.body !== cur.body) { set("body", opts.body); events.push({ kind: "body" }); }
        if (opts.status !== undefined && opts.status !== cur.status) {
            const s = ref.statuses.find(x => x.name === opts.status);
            if (!s) throw new Error(`issues.update: unknown status ${opts.status} — one of ${ref.statuses.map(x => x.name).join(", ")}`);
            set("status", s.name);
            sets.push(s.category === "done" || s.category === "canceled" ? "closed_at = COALESCE(closed_at, now())" : "closed_at = NULL");
            events.push({ kind: "status", data: { from: cur.status, to: s.name, category: s.category } });
        }
        if (opts.priority !== undefined && opts.priority !== cur.priority) {
            if (!(opts.priority >= 0 && opts.priority <= 4)) throw new Error("issues.update: priority must be 0..4");
            set("priority", Math.floor(opts.priority)); events.push({ kind: "priority", data: { from: cur.priority, to: opts.priority } });
        }
        // The form sends due on every save: only a real change is written and logged.
        const dueChanged = opts.due !== undefined && (await db.select({ sql: "SELECT ?::timestamptz IS DISTINCT FROM ?::timestamptz AS d", params: [cur.due_at, opts.due || null] }) as any[])[0].d;
        if (dueChanged) {
            set("due_at", opts.due || null, "::timestamptz"); events.push({ kind: "due", data: { to: opts.due || null } });
        }
        if (parentId !== undefined && parentId !== (cur.parent_id == null ? null : Number(cur.parent_id))) {
            set("parent_id", parentId); events.push({ kind: "parent", data: { to: opts.parent ?? null } });
        }
        if (opts.milestone !== undefined) { set("milestone_id", opts.milestone); events.push({ kind: "milestone", data: { to: opts.milestone } }); }
        const labels: string[] = [...cur.labels];
        for (const l of (opts.addLabels ?? []).map(x => String(x).trim()).filter(Boolean)) if (!labels.includes(l)) { labels.push(l); events.push({ kind: "label.add", data: { label: l } }); }
        for (const l of opts.removeLabels ?? []) { const i = labels.indexOf(l); if (i >= 0) { labels.splice(i, 1); events.push({ kind: "label.remove", data: { label: l } }); } }
        if (labels.length !== cur.labels.length || labels.some((l, i) => l !== cur.labels[i])) {
            sets.push("labels = ARRAY(SELECT jsonb_array_elements_text(?::jsonb))");
            params.push(JSON.stringify(labels));
        }
        for (const a of add) {
            const r = await db.select({ sql: "INSERT INTO issues.issue_assignee (issue_id, assignee_type, assignee_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING RETURNING 1", params: [ref.id, a.type, a.id] });
            if (r.length) events.push({ kind: "assignee.add", data: { who: `${a.type}:${a.id}` } });
        }
        for (const a of remove) {
            const r = await db.select({ sql: "DELETE FROM issues.issue_assignee WHERE issue_id = ? AND assignee_type = ? AND assignee_id = ? RETURNING 1", params: [ref.id, a.type, a.id] });
            if (r.length) events.push({ kind: "assignee.remove", data: { who: `${a.type}:${a.id}` } });
        }
        if (!events.length) return;
        await db.run({ sql: `UPDATE issues.issue SET ${[...sets, "updated_at = now()"].join(", ")} WHERE id = ?`, params: [...params, ref.id] });
        await ctx.fns.issues.record({ issueId: ref.id, batchId, actor, events });
    } });

    await ctx.fns.issues.notify({ issueId: ref.id, batchId });
    ctx.fns.procs.events.refresh({ topic: "issues", reason: "update" });
    return (await ctx.fns.issues.select({ where: "i.id = ?", params: [ref.id] }))[0]!;
}
