/**
 * Full-text search over the person-visible chat transcripts for API clients (mobile app, another Hyper over hypermesh).
 *
 * Query: `q` (BM25 syntax as session.searchBm25: terms, "phrases", AND/OR), `agent` (only that chat), `limit`
 * (default 20, max 100). Only user and assistant messages of listed (nav) chats are returned — tool output,
 * hidden and archived chats stay out. Each hit carries the chat title so a client can show it without a second call.
 */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request; params: Record<string, string> }) {
    const url = new URL(opts.req.url);
    const q = (url.searchParams.get("q") ?? "").trim();
    if (!q) return Response.json({ error: "empty_query", message: "q is required" }, { status: 400 });
    if (q.length > 500) return Response.json({ error: "query_too_long", message: "q is at most 500 characters" }, { status: 400 });
    const agentId = url.searchParams.get("agent")?.trim() || undefined;
    const limit = Math.max(1, Math.min(100, Number.parseInt(url.searchParams.get("limit") ?? "", 10) || 20));
    let hits: types.session.Bm25Hit[];
    try { hits = await ctx.fns.session.searchBm25({ q, agentId, limit: Math.min(100, limit * 3) }); }
    catch { return Response.json({ error: "bad_query", message: "The search query could not be parsed" }, { status: 400 }); }
    hits = hits.filter(h => h.role === "user" || h.role === "assistant");
    const ids = [...new Set(hits.map(h => h.agentId))];
    const chats = ids.length ? await ctx.fns.procs.db.select({
        sql: `SELECT id, title FROM agents WHERE id IN (${ids.map(() => "?").join(", ")}) AND archived_at IS NULL AND visibility = 'nav'`,
        params: ids,
    }) as Array<{ id: string; title: string | null }> : [];
    const titles = new Map(chats.map(c => [c.id, c.title ?? ""]));
    const out = hits.filter(h => titles.has(h.agentId)).slice(0, limit).map(h => ({
        agentId: h.agentId, title: titles.get(h.agentId) ?? "", messageIdx: h.idx, role: h.role, ts: h.ts, score: h.score,
        snippet: h.snippet,
    }));
    return Response.json({ version: 1, q, hits: out });
}
