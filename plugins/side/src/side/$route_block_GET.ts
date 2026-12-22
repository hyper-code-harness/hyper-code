/**
 * Serves one btw card of a chat — the live region of a pending side question re-fetches it until the answer lands.
 * @param opts.req Incoming HTTP request (query agentId, idx).
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Incoming HTTP request. */
    req: Request;
}) {
    const url = new URL(opts.req.url);
    const agentId = String(url.searchParams.get("agentId") ?? "").trim();
    const idx = Number(url.searchParams.get("idx"));
    if (!agentId || !Number.isInteger(idx) || idx < 0) return new Response("bad request", { status: 400 });
    const [event] = await ctx.fns.session.getEvents({ id: agentId, fromIdx: idx, limit: 1 });
    if (!event || event.type !== "btw" || Number(event.idx) !== idx) return new Response("not found", { status: 404 });
    const html = await ctx.fns.agent.renderEventHtml({ event, agentId });
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}
