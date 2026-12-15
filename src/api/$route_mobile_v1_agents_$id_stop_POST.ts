/** Stops a running agent from the native mobile client. */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request; params: Record<string, string> }) {
    const id = opts.params.id!;
    const agent: any = await ctx.fns.agent.getLive({ id });
    if (!agent) return Response.json({ error: "not_found", message: "Agent not found" }, { status: 404 });
    await ctx.fns.agent.stop({ agent, clearQueue: true });
    return Response.json({ version: 1, ok: true, agentId: id });
}
