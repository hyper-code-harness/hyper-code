/**
 * Full-text search over the person-visible chat transcripts for API clients (mobile app, another Hyper over hypermesh).
 *
 * Query: `q` (BM25 syntax as session.searchBm25: terms, "phrases", AND/OR), `agent` (only that chat), `limit`
 * (default 20, max 100), `files` (0 = messages only). Searches user and assistant messages and the files attached to
 * chats (name and extracted text: text files, PDFs) of listed (nav) chats — tool output, hidden and archived chats stay
 * out. Hits are `kind: "message"` or `kind: "file"` (with `attachment: { id, name, mimeType, size }`, downloadable at
 * /api/mobile/v1/agents/:id/attachments/:attachment); each carries the chat title.
 */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request; params: Record<string, string> }) {
    const url = new URL(opts.req.url);
    const q = (url.searchParams.get("q") ?? "").trim();
    if (!q) return Response.json({ error: "empty_query", message: "q is required" }, { status: 400 });
    if (q.length > 500) return Response.json({ error: "query_too_long", message: "q is at most 500 characters" }, { status: 400 });
    const agentId = url.searchParams.get("agent")?.trim() || undefined;
    const limit = Math.max(1, Math.min(100, Number.parseInt(url.searchParams.get("limit") ?? "", 10) || 20));
    const withFiles = url.searchParams.get("files") !== "0";
    let hits: types.session.Bm25Hit[];
    try { hits = await ctx.fns.session.searchBm25({ q, agentId, limit: Math.min(100, limit * 3), roles: ["user", "assistant"] }); }
    catch { return Response.json({ error: "bad_query", message: "The search query could not be parsed" }, { status: 400 }); }
    hits = hits.filter(h => h.role === "user" || h.role === "assistant");
    const files = withFiles ? await ctx.fns.attachments.search({ q, agentId, limit }) : [];
    const ids = [...new Set([...hits.map(h => h.agentId), ...files.map(f => f.agentId)])];
    const chats = ids.length ? await ctx.fns.procs.db.select({
        sql: `SELECT id, title FROM agents WHERE id IN (${ids.map(() => "?").join(", ")}) AND archived_at IS NULL AND visibility = 'nav'`,
        params: ids,
    }) as Array<{ id: string; title: string | null }> : [];
    const titles = new Map(chats.map(c => [c.id, c.title ?? ""]));
    const messages = hits.filter(h => titles.has(h.agentId)).map(h => ({
        kind: "message" as const, agentId: h.agentId, title: titles.get(h.agentId) ?? "", messageIdx: h.idx, role: h.role, ts: h.ts, score: h.score,
        snippet: h.snippet,
    }));
    const fileHits = files.filter(f => titles.has(f.agentId)).map(f => ({
        kind: "file" as const, agentId: f.agentId, title: titles.get(f.agentId) ?? "", messageIdx: f.messageIdx, role: "user", ts: f.ts, score: f.score,
        snippet: f.snippet, attachment: { id: f.id, name: f.name, mimeType: f.mimeType, size: f.size },
    }));
    // A file whose name matches outranks messages; a file that matches only inside comes after them.
    const out = [...fileHits.filter(f => f.score >= 2), ...messages, ...fileHits.filter(f => f.score < 2)].slice(0, limit);
    return Response.json({ version: 1, q, hits: out });
}
