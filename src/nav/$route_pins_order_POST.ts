/** POST /nav/pins/order — saves the person's order of pinned chats. Form field `ids`: chat ids separated by commas. */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request; params: Record<string, string> }) {
    const ids = String((await opts.req.formData()).get("ids") ?? "").split(",").map(id => id.trim()).filter(Boolean);
    if (!ids.length || ids.some(id => !/^[A-Za-z0-9_-]+$/.test(id))) return new Response("ids are required", { status: 400 });
    await ctx.fns.auth.reorderPins({ agentIds: ids });
    // {} and not null: htmx reads detail.cancelled of every event, and a null detail breaks its request queue.
    return new Response(null, { status: 204, headers: { "HX-Trigger": JSON.stringify({ "nav-refresh": {}, "dock-refresh": {} }) } });
}
