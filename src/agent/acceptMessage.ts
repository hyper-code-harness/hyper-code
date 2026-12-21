/**
 * Persist a submitted chat turn (or queue/steer it) with attachments and schedule its agent.
 *
 * The HTTP side of a chat submission: reads text, files and optional `mode` (`queue` | `steer`) from the request and hands them to agent.submitMessage. Callers must authenticate and resolve the durable agent before calling.
 * @param opts.req Text or multipart chat request.
 * @param opts.params Route values containing the existing agent id.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Text or multipart chat request. */
        req: Request;
        /** Route values containing the existing agent id. */
        params: Record<string, string>;
    },
): Promise<Response> {
    const req = opts.req;
    const id = opts.params.id!;
    // Whether the agent exists is submitMessage's answer (not_found below): it brings an archived agent back first.
    const known = (await ctx.fns.procs.db.select({ sql: "SELECT 1 FROM agents WHERE id = ?", params: [id] })) as any[];
    if (!known.length) return Response.json({ error: "not found" }, { status: 404 });

    const reqUrl = new URL(req.url);
    let text = "";
    let requestId = req.headers.get("idempotency-key")?.trim() ?? "";
    let mode = (reqUrl.searchParams.get("mode") ?? "").trim().toLowerCase();
    let files: File[] = [];
    const ct = String(req.headers.get("content-type") ?? "");
    if (ct.startsWith("multipart/form-data") || ct.startsWith("application/x-www-form-urlencoded")) {
        const form = await req.formData();
        const rawRequestId = form.get("requestId");
        requestId ||= typeof rawRequestId === "string" ? rawRequestId.trim() : "";
        const modeValues = form.getAll("mode").filter((value): value is string => typeof value === "string" && value.trim().length > 0);
        if (modeValues.length) mode = modeValues[modeValues.length - 1]!.trim().toLowerCase();
        if (form.has("text")) {
            const rawText = form.get("text");
            text = typeof rawText === "string" ? rawText.trim() : "";
        } else {
            const lines: string[] = [];
            for (const [name, value] of form.entries()) {
                if (typeof value === "string" && name !== "mode" && name !== "requestId") lines.push(`${name}: ${value}`);
            }
            text = lines.join("\n").trim();
        }
        files = [...form.getAll("files"), ...form.getAll("file")].filter(value => value instanceof File && value.size > 0) as File[];
    } else text = (await req.text()).trim();
    if (!text && files.length === 0) return Response.json({ error: "empty input" }, { status: 400 });
    if (mode && mode !== "queue" && mode !== "steer") return Response.json({ error: "invalid mode" }, { status: 400 });

    const explicitSeconds = reqUrl.searchParams.get("debounceSeconds");
    let out: Awaited<ReturnType<typeof ctx.fns.agent.submitMessage>>;
    try {
        out = await ctx.fns.agent.submitMessage({
            agentId: id,
            text,
            files,
            requestId,
            ...(mode ? { mode: mode as "queue" | "steer" } : {}),
            ...(explicitSeconds != null ? { debounceMs: Math.max(0, Number(explicitSeconds) * 1000) } : {}),
        });
    } catch (error: any) {
        if (error?.code === "bad_input") return Response.json({ error: String(error.message) }, { status: 400 });
        if (error?.code === "not_found") return Response.json({ error: "not found" }, { status: 404 });
        throw error;
    }
    if (out.duplicate) {
        if (req.headers.get("hx-request") === "true") return new Response(null, { status: 204 });
        return Response.json({ ok: true, duplicate: true, messageIdx: out.messageIdx });
    }
    if (req.headers.get("hx-request") === "true") return new Response(null, { status: 204 });
    if (String(req.headers.get("accept") ?? "").includes("text/html")) return new Response(null, { status: 303, headers: { location: `/agent/${encodeURIComponent(id)}` } });
    return Response.json({
        ok: true,
        queued: out.queued,
        ...(out.queueItemId ? { queueItemId: out.queueItemId } : {}),
        ...(out.steered ? { steered: true } : {}),
        sendAt: out.sendAt,
        messageIdx: out.messageIdx,
        attachments: out.attachments,
    });
}
