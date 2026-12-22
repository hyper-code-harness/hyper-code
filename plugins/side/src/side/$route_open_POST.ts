/** POST /side/open — reopen a side chat on its host's canvas (sideId), or start an empty one beside agentId. */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request }): Promise<Response> {
    const form = await opts.req.formData().catch(() => null);
    const agentId = String(form?.get("agentId") ?? "").trim();
    const sideId = String(form?.get("sideId") ?? "").trim();
    if (!agentId) return new Response("agentId is required", { status: 400 });
    try {
        if (sideId) {
            const side: any = await ctx.fns.agent.getLive({ id: sideId, touch: false });
            const hostId = String(side?.scratchpad?.side?.hostId ?? "");
            if (!hostId) return new Response("not a side chat", { status: 404 });
            await ctx.fns.canvas.show({ agentId: hostId, kind: "side.chat", args: { sideId }, title: String(side.title || sideId) });
        } else {
            await ctx.fns.side.start({ agentId });
        }
    } catch (error: any) {
        return new Response(String(error?.message ?? error), { status: 400 });
    }
    return new Response(null, { status: 204 });
}
