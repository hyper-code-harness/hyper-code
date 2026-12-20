/**
 * Handles `POST /agent/:id/side` to create a hidden side-fork or focus an existing side chat on the parent's canvas.
 * @param opts.req Incoming HTTP request (JSON or form body with optional `quote`, `messageId`, `question`, `title`, or `sideId`).
 * @param opts.params Route path parameters containing the parent agent `id`.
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
    const id = String(opts.params.id ?? "").trim();
    const parent = (ctx.state as any).agent?.[id] ?? await ctx.fns.session.load({ id });
    if (!parent) return Response.json({ error: "not found" }, { status: 404 });

    const body = await readBody(opts.req);
    const sideId = body.sideId.trim();
    if (sideId) {
        const existing = (ctx.state as any).agent?.[sideId] ?? await ctx.fns.session.load({ id: sideId });
        const ownerId = existing?.meta?.kind === "side" && typeof (existing.scratchpad as any)?.side?.parentId === "string" && (existing.scratchpad as any).side.parentId.trim()
            ? String((existing.scratchpad as any).side.parentId).trim()
            : existing?.parentId;
        if (!existing || ownerId !== parent.id) return Response.json({ error: "side chat not found" }, { status: 404 });
        const tab = await ctx.fns.canvas.show({
            agentId: parent.id,
            kind: "agent.side",
            args: { sideAgentId: existing.id },
            title: existing.title || `Side: ${existing.id}`,
        });
        if (opts.req.headers.get("hx-request") === "true") return new Response(null, { status: 204 });
        return Response.json({ ok: true, sideAgentId: existing.id, canvasAgentId: parent.id, title: existing.title, tabId: tab.id, canvasOpen: true });
    }

    const out = await ctx.fns.agent.startSide({
        id: parent.id,
        ...(body.quote ? { quote: body.quote } : {}),
        ...(body.messageId ? { messageId: body.messageId } : {}),
        ...(body.question ? { question: body.question } : {}),
        ...(body.title ? { title: body.title } : {}),
    });
    const canvasAgentId = String((out.agent.scratchpad as any)?.side?.parentId ?? parent.id);
    if (opts.req.headers.get("hx-request") === "true") return new Response(null, { status: 204 });
    return Response.json({ ok: true, sideAgentId: out.agent.id, canvasAgentId, title: out.agent.title, tabId: out.tab.id, canvasOpen: true });
}

async function readBody(req: Request): Promise<{ quote: string; messageId: string; question: string; title: string; sideId: string }> {
    const empty = { quote: "", messageId: "", question: "", title: "", sideId: "" };
    const ct = String(req.headers.get("content-type") ?? "");
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    if (ct.includes("application/json")) {
        let data: any = null;
        try {
            data = await req.json();
        } catch {
            /* invalid or empty JSON body falls back to empty fields */
            return empty;
        }
        return {
            quote: str(data?.quote),
            messageId: str(data?.messageId),
            question: str(data?.question),
            title: str(data?.title),
            sideId: str(data?.sideId),
        };
    }
    if (ct.startsWith("multipart/form-data") || ct.startsWith("application/x-www-form-urlencoded")) {
        const form = await req.formData();
        const get = (key: string) => {
            const val = form.get(key);
            return typeof val === "string" ? val : "";
        };
        return {
            quote: get("quote"),
            messageId: get("messageId"),
            question: get("question"),
            title: get("title"),
            sideId: get("sideId"),
        };
    }
    return empty;
}
