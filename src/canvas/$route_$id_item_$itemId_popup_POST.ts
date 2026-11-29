// POST /canvas/:id/item/:itemId/popup — the page of a canvas tab asks for its popup (hyper.popup). Which
// function draws it is declared by the tab's kind (Kind.popup): the page sends only params, never a name.
// canvas.js posts here with htmx and swaps the answer into the shell popup, opened beside the point the
// page gave.
/** Draws the popup a canvas tab's page asked for, with the function its kind declares. */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request; params: Record<string, string> }): Promise<Response> {
    const agentId = String(opts.params.id ?? "");
    const itemId = Number(opts.params.itemId);
    if (!Number.isInteger(itemId)) return Response.json({ error: "invalid item id" }, { status: 400 });
    // The params are small; a body that says it is large is refused before it is read.
    if (Number(opts.req.headers.get("content-length") ?? 0) > 16384) return Response.json({ error: "popup params are limited to 4 KB" }, { status: 413 });
    const form = await opts.req.formData().catch(() => null);
    const raw = String(form?.get("params") ?? "{}");
    if (raw.length > 4096) return Response.json({ error: "popup params are limited to 4 KB" }, { status: 400 });
    let params: any = null;
    try { params = JSON.parse(raw); } catch {}
    if (!params || typeof params !== "object" || Array.isArray(params)) return Response.json({ error: "popup params must be an object" }, { status: 400 });
    const item = (await ctx.fns.canvas.list({ agentId })).find(i => i.id === itemId);
    if (!item) return Response.json({ error: "no such tab" }, { status: 404 });
    const method = (((ctx.state as any).canvas?.kinds ?? {})[item.kind] as types.canvas.Registered | undefined)?.popup;
    if (!method) return Response.json({ error: `a ${item.kind} tab has no popup` }, { status: 404 });
    let fn: any = ctx.fns;
    try { for (const part of method.split(".")) fn = fn[part]; } catch { fn = null; }
    if (typeof fn !== "function") return Response.json({ error: `popup function not found: ${method}` }, { status: 404 });
    try {
        // agentId and itemId come from the address the trusted page posted to, after the page's own params.
        return ctx.fns.procs.http.toResponse({ value: await fn({ ...params, agentId, itemId }) });
    } catch (error: any) {
        return Response.json({ error: String(error?.message ?? error) }, { status: 400 });
    }
}
