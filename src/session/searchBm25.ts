// BM25 keyword search over all transcripts (ParadeDB @@@ on messages_bm25).
// Returns hits ordered by relevance with a highlighted snippet (<b>…</b>).
// Query syntax: bare terms (OR by default), "quoted phrases", AND/OR, field:term.
//   ctx.fns.session.searchBm25({ q: "postgres migration", agentId?: "cf", limit?: 20 })
/** Search bm25 for the runtime. */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Q used by the operation. */
    q: string;
        /** Agent id used by the operation. */
    agentId?: string;
        /** Maximum number of results to return. */
    limit?: number;
        /** Only messages of these roles (e.g. user, assistant); filtered inside the query, before the limit. */
    roles?: string[] },
): Promise<types.session.Bm25Hit[]> {
    const limit = Math.min(Math.max(1, opts.limit ?? 20), 100);
    const roles = (opts.roles ?? []).filter(r => /^[a-z_]{1,20}$/.test(r));
    let where = "content @@@ ?";
    const params: unknown[] = [opts.q];
    if (opts.agentId) { where += " AND agent_id = ?"; params.push(opts.agentId); }
    if (roles.length) { where += ` AND role IN (${roles.map(() => "?").join(", ")})`; params.push(...roles); }
    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT agent_id AS "agentId", idx, role, ts,
                     paradedb.score(id) AS score,
                     paradedb.snippet(content) AS snippet
                FROM messages
               WHERE ${where}
               ORDER BY score DESC
               LIMIT ${limit}`,
        params,
    });
    return rows.map((r: any) => ({
        agentId: r.agentId,
        idx: Number(r.idx),
        role: r.role,
        ts: Number(r.ts),
        score: Number(r.score),
        snippet: String(r.snippet ?? ""),
    }));
}
