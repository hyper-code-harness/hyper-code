/**
 * Serves the live HTML fragment of pending queued follow-up messages for an agent.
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
    const row = ((await ctx.fns.procs.db.select({ sql: "SELECT id FROM agents WHERE id = ?", params: [id] })) as any[])[0];
    if (!row) return new Response("not found", { status: 404 });
    const html = await ctx.fns.agent.queueTray({ agentId: id });
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}
