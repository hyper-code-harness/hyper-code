/**
 * Removes one pending queued follow-up message before dispatch.
 * @param opts.req Incoming HTTP request.
 * @param opts.params Route path parameters containing `id` and `itemId`.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Incoming HTTP request. */
        req: Request;
        /** Route path parameters containing `id` and `itemId`. */
        params: Record<string, string>;
    },
): Promise<Response> {
    const id = opts.params.id!;
    const itemId = opts.params.itemId!;
    const known = ((await ctx.fns.procs.db.select({ sql: "SELECT 1 FROM agents WHERE id = ?", params: [id] })) as any[])[0];
    if (!known) return Response.json({ error: "not found" }, { status: 404 });
    const out = await ctx.fns.agent.removeQueuedMessage({ agentId: id, itemId });
    if (!out.removed) return Response.json({ error: "not found" }, { status: 404 });
    if (opts.req.headers.get("hx-request") === "true") return new Response(null, { status: 204 });
    return Response.json({ ok: true, removed: true, itemId });
}
