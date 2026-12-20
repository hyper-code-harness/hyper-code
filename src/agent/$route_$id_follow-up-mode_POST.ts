/**
 * Toggles or sets the per-agent `followUpMode` ("queue" | "steer") setting and refreshes the composer.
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

    let requested = (new URL(opts.req.url).searchParams.get("mode") ?? "").trim().toLowerCase();
    const ct = String(opts.req.headers.get("content-type") ?? "");
    if (!requested && (ct.startsWith("multipart/form-data") || ct.startsWith("application/x-www-form-urlencoded"))) {
        const form = await opts.req.formData();
        const raw = form.get("mode");
        if (typeof raw === "string") requested = raw.trim().toLowerCase();
    }
    if (requested && requested !== "queue" && requested !== "steer") {
        return Response.json({ error: "invalid mode" }, { status: 400 });
    }
    const current = await ctx.fns.agent.followUpMode({ agentId: id });
    const next: "queue" | "steer" = requested === "queue" || requested === "steer"
        ? requested
        : current === "queue" ? "steer" : "queue";
    await ctx.fns.settings.set({ module: "agent", scopeType: "agent", scopeId: id, key: "followUpMode", value: next });

    // Best-effort live refresh so the busy send controls flip immediately.
    try { ctx.fns.procs.events?.refresh?.({ topic: `agent:${id}`, reason: "follow-up-mode" }); } catch {}

    if (opts.req.headers.get("hx-request") === "true") return new Response(null, { status: 204 });
    return Response.json({ ok: true, followUpMode: next });
}
