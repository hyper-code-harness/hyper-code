/**
 * Swaps one snapshot block of an answer: run it again now (`mode=live`, nothing saved) or back to its stored original.
 *
 * Form fields: `idx` (assistant event index), `hash` (block hash, markdown.fenceBlocks), `mode` (live | original).
 * Answers the new frame (agent.snapshotFrame) for hx-swap="outerHTML"; 404 when the event or the block is gone.
 * @param opts.req Incoming HTTP request.
 * @param opts.params Route path parameters.
 */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request; params: Record<string, string> }) {
    const id = opts.params.id!;
    const form = await opts.req.formData();
    const idx = Number(form.get("idx"));
    const hash = String(form.get("hash") ?? "");
    const mode = form.get("mode") === "live" ? "live" : "original";
    if (!Number.isInteger(idx) || idx < 0 || !hash) return new Response("bad request", { status: 400 });
    const rows = (await ctx.fns.procs.db.select({ sql: "SELECT payload, ts FROM events WHERE agent_id = ? AND idx = ? AND type = 'assistant'", params: [id, idx] })) as any[];
    if (!rows[0]) return new Response("not found", { status: 404 });
    let event: any;
    try { event = JSON.parse(rows[0].payload); } catch { return new Response("not found", { status: 404 }); }
    const block = ctx.fns.markdown.fenceBlocks({ source: String(event.text ?? ""), all: true }).find(b => b.hash === hash);
    if (!block) return new Response("not found", { status: 404 });
    const stored = event.snapshots?.[hash];
    const html = await ctx.fns.agent.snapshotFrame({
        agentId: id, eventIdx: idx, block, html: typeof stored === "string" ? stored : null,
        ts: Number(rows[0].ts) || undefined, mode, interactive: true,
    });
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}
