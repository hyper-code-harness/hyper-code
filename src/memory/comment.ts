/**
 * Comment on a memory record (memory v2): a remark, a doubt or "this broke on X" without changing the record
 *
 * Adds a comment with its author and time to memory_comments and bumps the record's comment count. Comments come
 * back with memory.get({ key, detail: "all" }). Use it when you are not sure enough to change the record (memory.fix)
 * or want to leave context for the next reader; anyone who sees the record may comment, system records included.
 * @param opts.key Record key.
 * @param opts.body Comment text, Markdown.
 * @param opts.level Only this level; the project record first, then system, when omitted.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Record key. */
        key: string;
        /** Comment text, Markdown. */
        body: string;
        /** Only this level; the project record first, then system, when omitted. */
        level?: "project" | "user" | "system";
    },
): Promise<{ id: number; key: string; level: string; comments: number }> {
    if (!String(opts.body ?? "").trim()) throw new Error("memory.comment: body is required");
    const s = await ctx.fns.memory.scope({});
    const where = ["key = ?", "(level = 'system' or (level = 'project' and project_id = ?) or (level = 'user' and user_id = ?))"];
    const params: any[] = [opts.key, s.projectId, s.userId];
    if (opts.level) { where.push("level = ?"); params.push(opts.level); }
    const rows: any[] = await ctx.fns.procs.db.select({ sql: `select id, level from memories where ${where.join(" and ")} order by case level when 'project' then 0 when 'user' then 1 else 2 end limit 1`, params });
    const r = rows[0];
    if (!r) throw new Error(`memory.comment: no record ${opts.key}`);
    const ins: any[] = await ctx.fns.procs.db.select({ sql: "insert into memory_comments (memory_id, author, body, at) values (?, ?, ?, ?) returning id", params: [r.id, s.agentId, opts.body, Date.now()] });
    const up: any[] = await ctx.fns.procs.db.select({ sql: "update memories set comment_count = comment_count + 1 where id = ? returning comment_count", params: [r.id] });
    ctx.fns.procs.events.refresh({ topic: "memory", reason: "memory commented" });
    return { id: Number(ins[0]?.id), key: opts.key, level: r.level, comments: Number(up[0]?.comment_count ?? 0) };
}
