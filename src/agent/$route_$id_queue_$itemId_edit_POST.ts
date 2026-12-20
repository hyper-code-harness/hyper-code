/**
 * Updates one pending queued follow-up message in place before dispatch.
 * @param opts.req Incoming HTTP request containing updated `text`.
 * @param opts.params Route path parameters containing `id` and `itemId`.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Incoming HTTP request containing updated `text`. */
        req: Request;
        /** Route path parameters containing `id` and `itemId`. */
        params: Record<string, string>;
    },
): Promise<Response> {
    const id = opts.params.id!;
    const itemId = opts.params.itemId!;
    const known = ((await ctx.fns.procs.db.select({ sql: "SELECT 1 FROM agents WHERE id = ?", params: [id] })) as any[])[0];
    if (!known) return Response.json({ error: "not found" }, { status: 404 });

    let text = "";
    const ct = String(opts.req.headers.get("content-type") ?? "");
    if (ct.startsWith("multipart/form-data") || ct.startsWith("application/x-www-form-urlencoded")) {
        const form = await opts.req.formData();
        const rawText = form.get("text");
        text = typeof rawText === "string" ? rawText.trim() : "";
    } else if (ct.startsWith("application/json")) {
        const body: any = await opts.req.json().catch(() => null);
        text = typeof body?.text === "string" ? body.text.trim() : "";
    } else {
        text = (await opts.req.text()).trim();
    }

    let out: Awaited<ReturnType<typeof ctx.fns.agent.editQueuedMessage>>;
    try {
        out = await ctx.fns.agent.editQueuedMessage({ agentId: id, itemId, text });
    } catch (error: any) {
        if (error?.code === "bad_input") return Response.json({ error: String(error.message) }, { status: 400 });
        throw error;
    }
    if (!out.updated) return Response.json({ error: "not found" }, { status: 404 });
    if (opts.req.headers.get("hx-request") === "true") return new Response(null, { status: 204 });
    return Response.json({ ok: true, item: out.item });
}
