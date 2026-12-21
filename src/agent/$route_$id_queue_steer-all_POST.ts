/**
 * Combines all pending queued follow-up messages for an agent in FIFO order and steers immediately.
 * @param opts.req Incoming HTTP request.
 * @param opts.params Route path parameters containing `id`.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Incoming HTTP request. */
        req: Request;
        /** Route path parameters containing `id`. */
        params: Record<string, string>;
    },
): Promise<Response> {
    const id = opts.params.id!;
    const known = ((await ctx.fns.procs.db.select({ sql: "SELECT 1 FROM agents WHERE id = ?", params: [id] })) as any[])[0];
    if (!known) return Response.json({ error: "not found" }, { status: 404 });
    const out = await ctx.fns.agent.steerAllQueuedMessages({ agentId: id });
    if (out.count === 0) return Response.json({ error: "not found", steered: false, count: 0 }, { status: 404 });
    if (opts.req.headers.get("hx-request") === "true") return new Response(null, { status: 204 });
    return Response.json({
        ok: true,
        steered: out.steered,
        count: out.count,
        messageIdx: out.messageIdx,
        sendAt: out.sendAt,
    });
}
