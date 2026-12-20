/**
 * Fork a session before a user message and submit replacement prompt text.
 * @param opts.req Incoming HTTP request with replacement `text`.
 * @param opts.params Route parameters containing source agent `id` and message `idx`.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Incoming HTTP request. */
        req: Request;
        /** Route path parameters. */
        params: Record<string, string>;
    },
): Promise<Response> {
    const req = opts.req;
    const id = String(opts.params.id ?? "");
    const idx = Number(opts.params.idx);

    let text = "";
    let requestId = req.headers.get("idempotency-key")?.trim() ?? "";
    const ct = String(req.headers.get("content-type") ?? "").toLowerCase();
    if (ct.startsWith("multipart/form-data") || ct.startsWith("application/x-www-form-urlencoded")) {
        const form = await req.formData();
        const rawText = form.get("text");
        if (typeof rawText === "string") text = rawText;
        const rawReqId = form.get("requestId");
        if (!requestId && typeof rawReqId === "string") requestId = rawReqId.trim();
    } else if (ct.startsWith("application/json")) {
        let body: unknown;
        try { body = await req.json(); } catch { return Response.json({ error: "invalid json" }, { status: 400 }); }
        if (body && typeof body === "object") {
            const obj = body as Record<string, unknown>;
            if (typeof obj.text === "string") text = obj.text;
            if (!requestId && typeof obj.requestId === "string") requestId = obj.requestId.trim();
        }
    } else {
        text = await req.text();
    }

    const explicitSeconds = new URL(req.url).searchParams.get("debounceSeconds");
    const debounceMs = explicitSeconds != null && Number.isFinite(Number(explicitSeconds))
        ? Math.max(0, Number(explicitSeconds) * 1000)
        : undefined;

    let out: Awaited<ReturnType<typeof ctx.fns.session.forkAtMessage>>;
    try {
        out = await ctx.fns.session.forkAtMessage({
            id,
            idx,
            text,
            ...(requestId ? { requestId } : {}),
            ...(debounceMs != null ? { debounceMs } : {}),
        });
    } catch (error: any) {
        if (error?.code === "bad_input") return Response.json({ error: String(error.message) }, { status: 400 });
        if (error?.code === "not_found") return Response.json({ error: String(error.message) }, { status: 404 });
        throw error;
    }

    if (req.headers.get("hx-request") === "true") {
        return new Response(null, { status: 204, headers: { "HX-Redirect": out.url } });
    }
    if (String(req.headers.get("accept") ?? "").includes("application/json")) {
        return Response.json({
            ok: true,
            id: out.agent.id,
            url: out.url,
            messageIdx: out.messageIdx,
            groupId: out.groupId,
        }, { status: 201 });
    }
    return new Response(null, { status: 303, headers: { location: out.url } });
}
