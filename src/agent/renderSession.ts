/**
 * Returns the session an agent's answers are rendered with: the agent itself, so fenced blocks read files from its workspace.
 *
 * The live agent when it is loaded; otherwise a minimal one ({ id, workspaceDir, workspaceHost }) from one SELECT.
 * Resolve it once per page and pass it down — never once per event.
 * @param opts.agentId Agent whose answers are rendered.
 */
export default async function (ctx: Context, _session: Session | null, opts: { agentId: string }): Promise<Session> {
    const live = (ctx.state as any).agent?.[opts.agentId];
    if (live) return ctx.fns.session.forAgent({ agent: live });
    const rows = (await ctx.fns.procs.db.select({ sql: "SELECT workspace_dir, workspace_host FROM agents WHERE id = ?", params: [opts.agentId] }).catch(() => [])) as any[];
    const agent = { id: opts.agentId, workspaceDir: String(rows[0]?.workspace_dir ?? ""), workspaceHost: String(rows[0]?.workspace_host ?? "") };
    return ctx.fns.session.forAgent({ agent: agent as unknown as types.agent.Agent });
}
