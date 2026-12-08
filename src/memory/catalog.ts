/**
 * Catalog of memory records (memory v2): key, kind and title of everything the agent sees
 *
 * Each row has the summary and textChars — the length of the full text (memory.get detail full); 0 or about the
 * summary's length means the summary is all there is.
 * The table of contents of the new memory: the agent's project and system, active records, newest first. Each row
 * carries who created and last changed it and when, its rating (memory.rate) and read counters (memory.get).
 * Look here (or memory.search) before writing, then open a record with memory.get.
 * @param opts.level Only this level.
 * @param opts.kind Only this kind.
 * @param opts.includeObsolete Include obsolete records. @default false
 * @param opts.limit Maximum rows. @default 200 @minimum 1 @maximum 1000
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Only this level. */
        level?: "project" | "user" | "system";
        /** Only this kind. */
        kind?: string;
        /** Include obsolete records. @default false */
        includeObsolete?: boolean;
        /** Maximum rows. @default 200 @minimum 1 @maximum 1000 */
        limit?: number;
    },
): Promise<Array<{
    key: string; level: string; kind: string; title: string | null; summary: string; textChars: number; status: string; version: number; rating: number;
    createdBy: string | null; createdAt: number; updatedBy: string | null; updatedAt: number;
    reads: number; fullReads: number; lastReadAt: number | null; lastReadBy: string | null;
}>> {
    const s = await ctx.fns.memory.scope({});
    const where = ["(level = 'system' or (level = 'project' and project_id = ?) or (level = 'user' and user_id = ?))"];
    const params: any[] = [s.projectId, s.userId];
    if (!opts.includeObsolete) where.push("status = 'active'");
    if (opts.kind) { where.push("kind = ?"); params.push(opts.kind); }
    if (opts.level) { where.push("level = ?"); params.push(opts.level); }
    const limit = Math.min(Math.max(Number(opts.limit ?? 200), 1), 1000);
    const rows: any[] = await ctx.fns.procs.db.select({
        sql: `select key, level, kind, title, summary, length(coalesce(memory, ''))::int as text_chars, status, version, rating, created_by, created_at, updated_by, updated_at,
                     read_count, full_read_count, last_read_at, last_read_by
              from memories where ${where.join(" and ")} order by updated_at desc limit ${limit}`,
        params,
    });
    return rows.map(r => ({
        key: r.key, level: r.level, kind: r.kind, title: r.title ?? null, summary: r.summary, textChars: Number(r.text_chars ?? 0), status: r.status, version: Number(r.version), rating: Number(r.rating ?? 0),
        createdBy: r.created_by ?? null, createdAt: Number(r.created_at), updatedBy: r.updated_by ?? null, updatedAt: Number(r.updated_at),
        reads: Number(r.read_count ?? 0), fullReads: Number(r.full_read_count ?? 0),
        lastReadAt: r.last_read_at == null ? null : Number(r.last_read_at), lastReadBy: r.last_read_by ?? null,
    }));
}
