/**
 * Lists issues of a project (or all projects) in board order, with filters
 *
 * Archived issues are hidden unless asked for. `assignee: "me"` means the calling person or agent.
 * @param opts.project Issues key, Hyper project id or slug; omitted lists every project.
 * @param opts.status Status name.
 * @param opts.category Status category: backlog, todo, started, review, done, canceled, or `open` for not closed.
 * @param opts.assignee `user:<id>`, `agent:<id>` or `me`.
 * @param opts.label Label name.
 * @param opts.parent Only sub-issues of this key.
 * @param opts.q Text to find in title or body.
 * @param opts.archived Include archived issues. @default false
 * @param opts.limit Maximum rows. @default 200
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Issues key, Hyper project id or slug; omitted lists every project. */
    project?: string;
    /** Status name. */
    status?: string;
    /** Status category: backlog, todo, started, review, done, canceled, or `open` for not closed. */
    category?: string;
    /** `user:<id>`, `agent:<id>` or `me`. */
    assignee?: string;
    /** Label name. */
    label?: string;
    /** Only sub-issues of this key. */
    parent?: string;
    /** Text to find in title or body. */
    q?: string;
    /** Include archived issues. @default false */
    archived?: boolean;
    /** Maximum rows. @default 200 */
    limit?: number;
} = {}): Promise<types.issues.Issue[]> {
    const where: string[] = [], params: unknown[] = [];
    if (opts.project) { const p = await ctx.fns.issues.project({ project: opts.project }); where.push("i.project_id = ?"); params.push(p.projectId); }
    if (!opts.archived) where.push("i.archived_at IS NULL");
    if (opts.status) { where.push("i.status = ?"); params.push(opts.status); }
    if (opts.category === "open") where.push("i.closed_at IS NULL");
    else if (opts.category) { where.push("EXISTS (SELECT 1 FROM jsonb_array_elements(p.statuses) s WHERE s->>'name' = i.status AND s->>'category' = ?)"); params.push(opts.category); }
    if (opts.assignee) {
        let who = opts.assignee;
        if (who === "me") { const a = await ctx.fns.issues.actor({}); who = `${a.type}:${a.id}`; }
        const m = /^(user|agent):(.+)$/.exec(who);
        if (!m) throw new Error("issues.list: assignee must be user:<id>, agent:<id> or me");
        where.push("EXISTS (SELECT 1 FROM issues.issue_assignee a WHERE a.issue_id = i.id AND a.assignee_type = ? AND a.assignee_id = ?)"); params.push(m[1], m[2]);
    }
    if (opts.label) { where.push("i.labels @> ARRAY[?]::text[]"); params.push(opts.label); }
    if (opts.parent) { const p = await ctx.fns.issues.find({ key: opts.parent }); where.push("i.parent_id = ?"); params.push(p.id); }
    if (opts.q?.trim()) { where.push("(i.title ILIKE ? OR i.body ILIKE ?)"); const q = `%${opts.q.trim()}%`; params.push(q, q); }
    return await ctx.fns.issues.select({ where: where.join(" AND ") || "TRUE", params, limit: opts.limit });
}
