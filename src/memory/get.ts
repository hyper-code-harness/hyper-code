/**
 * Read one memory record (memory v2) at the detail you need: minimal, summary (default), full or all
 *
 * Looks the key up on the levels the agent sees — its project first, then system — unless `level` says which.
 * `detail` says how much comes back: `minimal` — title, kind and the meta below, no text; `summary` (default) — plus
 * the short version; `full` — plus the whole `memory` text; `all` — plus comments (memory.comment) and votes with
 * their notes (memory.rate). Start with summary and go further only when it is not enough. The answer says who created and last changed the record
 * and when, its rating (memory.rate) and read counters. Every read is recorded: a row in memory_reads (who, when,
 * summary or full) and the counters on the record (reads, fullReads, lastReadAt, lastReadBy), which memory.catalog
 * and memory.stats show. Obsolete records are returned too, with `status: "obsolete"` and the reason.
 * @param opts.key Record key, e.g. tools-only-with-reason.
 * @param opts.detail minimal, summary, full or all. @default summary
 * @param opts.level Read only this level.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Record key, e.g. tools-only-with-reason. */
        key: string;
        /** minimal, summary, full or all. @default summary */
        detail?: "minimal" | "summary" | "full" | "all";
        /** Read only this level. */
        level?: "project" | "user" | "system";
    },
): Promise<{
    id: number; key: string; level: string; projectId: string | null; kind: string; title: string | null; detail: string;
    summary?: string; memory?: string; comments?: Array<{ author: string | null; body: string; at: number }>;
    votes?: Array<{ agentId: string | null; vote: number; note: string | null; at: number }>;
    status: string; obsoleteReason: string | null; version: number; rating: number; commentCount: number;
    createdBy: string | null; createdAt: number; updatedBy: string | null; updatedAt: number;
    reads: number; fullReads: number; lastReadAt: number | null; lastReadBy: string | null;
} | null> {
    const detail = opts.detail ?? "summary";
    if (!["minimal", "summary", "full", "all"].includes(detail)) throw new Error("memory.get: detail is minimal, summary, full or all");
    const full = detail === "full" || detail === "all";
    const s = await ctx.fns.memory.scope({});
    const where = ["key = ?", "(level = 'system' or (level = 'project' and project_id = ?) or (level = 'user' and user_id = ?))"];
    const params: any[] = [opts.key, s.projectId, s.userId];
    if (opts.level) { where.push("level = ?"); params.push(opts.level); }
    const rows: any[] = await ctx.fns.procs.db.select({
        sql: `select * from memories where ${where.join(" and ")} order by case level when 'project' then 0 when 'user' then 1 else 2 end limit 1`,
        params,
    });
    const r = rows[0];
    if (!r) return null;
    const now = Date.now();
    await ctx.fns.procs.db.run({ sql: "insert into memory_reads (memory_id, agent_id, full_text, at) values (?, ?, ?, ?)", params: [r.id, s.agentId, full, now] });
    await ctx.fns.procs.db.run({
        sql: "update memories set read_count = read_count + 1, full_read_count = full_read_count + ?, last_read_at = ?, last_read_by = ? where id = ?",
        params: [full ? 1 : 0, now, s.agentId, r.id],
    });
    const comments = detail === "all"
        ? (await ctx.fns.procs.db.select({ sql: "select author, body, at from memory_comments where memory_id = ? order by at", params: [r.id] }) as any[])
            .map(c => ({ author: c.author ?? null, body: c.body, at: Number(c.at) }))
        : undefined;
    const votes = detail === "all"
        ? (await ctx.fns.procs.db.select({ sql: "select agent_id, vote, note, at from memory_votes where memory_id = ? order by at", params: [r.id] }) as any[])
            .map(v => ({ agentId: v.agent_id ?? null, vote: Number(v.vote), note: v.note ?? null, at: Number(v.at) }))
        : undefined;
    return {
        id: Number(r.id), key: r.key, level: r.level, projectId: r.project_id ?? null, kind: r.kind, title: r.title ?? null, detail,
        ...(detail !== "minimal" ? { summary: r.summary } : {}),
        ...(full ? { memory: r.memory } : {}),
        ...(detail === "all" ? { comments, votes } : {}),
        status: r.status, obsoleteReason: r.obsolete_reason ?? null, version: Number(r.version),
        rating: Number(r.rating ?? 0), commentCount: Number(r.comment_count ?? 0),
        createdBy: r.created_by ?? null, createdAt: Number(r.created_at), updatedBy: r.updated_by ?? null, updatedAt: Number(r.updated_at),
        // counters including this read
        reads: Number(r.read_count ?? 0) + 1, fullReads: Number(r.full_read_count ?? 0) + (full ? 1 : 0), lastReadAt: now, lastReadBy: s.agentId,
    };
}
