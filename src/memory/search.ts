/**
 * Search memory records (memory v2) by words in key, title, summary and text
 *
 * Full-text (bm25) search over the records the agent sees: its project and system. Returns the best matches with
 * their summary — enough to decide which one to open with memory.get. Obsolete records are left out unless asked.
 * @param opts.query Words to look for, e.g. "migration order watcher".
 * @param opts.kind Only records of this kind.
 * @param opts.level Only this level.
 * @param opts.includeObsolete Include obsolete records. @default false
 * @param opts.limit Maximum results. @default 10 @minimum 1 @maximum 100
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Words to look for, e.g. "migration order watcher". */
        query: string;
        /** Only records of this kind. */
        kind?: string;
        /** Only this level. */
        level?: "project" | "user" | "system";
        /** Include obsolete records. @default false */
        includeObsolete?: boolean;
        /** Maximum results. @default 10 @minimum 1 @maximum 100 */
        limit?: number;
    },
): Promise<Array<{ words: string[]; match: string | null; key: string; level: string; kind: string; title: string | null; summary: string; textChars: number; status: string; version: number; score: number }>> {
    const q = String(opts.query ?? "").trim();
    if (!q) throw new Error("memory.search: query is required; memory.catalog lists everything");
    const s = await ctx.fns.memory.scope({});
    const where = ["(level = 'system' or (level = 'project' and project_id = ?) or (level = 'user' and user_id = ?))"];
    const params: any[] = [s.projectId, s.userId];
    if (!opts.includeObsolete) where.push("status = 'active'");
    if (opts.kind) { where.push("kind = ?"); params.push(opts.kind); }
    if (opts.level) { where.push("level = ?"); params.push(opts.level); }
    const limit = Math.min(Math.max(Number(opts.limit ?? 10), 1), 100);
    const fields = ["key", "kind", "title", "summary", "memory"];
    const match = "(" + fields.map(f => `${f} @@@ paradedb.match('${f}', ?)`).join(" or ") + ")";
    const rows: any[] = await ctx.fns.procs.db.select({
        sql: `select key, level, kind, title, summary, length(coalesce(memory, ''))::int as text_chars, status, version, paradedb.score(id) as score from memories
              where ${match} and ${where.join(" and ")} order by score desc, updated_at desc limit ${limit}`,
        params: [...fields.map(() => q), ...params],
    });
    // The line of the full text that holds a query word, so a hit can be judged without memory.get.
    const qw = q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2).map(w => w.slice(0, 5));
    const texts: any[] = rows.length ? await ctx.fns.procs.db.select({ sql: `select key, memory from memories where key = any(?) and ${where.join(" and ")}`, params: [rows.map(r => r.key), ...params] }) : [];
    const lineOf = (k: string) => { const t = String(texts.find(x => x.key === k)?.memory ?? ""); return t.split("\n").find(l => qw.some(w => l.toLowerCase().includes(w)))?.trim().slice(0, 200) ?? null; };
    // Which query words the record's key, title and summary share: a hit on one general project word is not a duplicate.
    const wordsOf = (r: any) => { const t = `${String(r.key).replace(/[-_./]/g, " ")} ${r.title ?? ""} ${r.summary}`.toLowerCase(); return [...new Set(q.split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2 && t.includes(w.toLowerCase().slice(0, 5))))]; };
    return rows.map(r => ({ words: wordsOf(r), match: lineOf(r.key), key: r.key, level: r.level, kind: r.kind, title: r.title ?? null, summary: r.summary, textChars: Number(r.text_chars ?? 0), status: r.status, version: Number(r.version), score: Number(r.score) }));
}
