/**
 * Draws the goal button of a chat's message box: a target icon that opens the goal editor.
 *
 * Use in the composer meters, beside the subagents and background-jobs badges. Always returns the target icon button, so a goal can be set from the same place: grey while the chat has no goal or the goal is off (paused, reached, stopped by the checker), blue while the goal is active (colour only, no background). The tooltip says the state and the goal; a click opens agent.goalPopup. Returns an empty string only when the chat does not exist or the viewer may not see it.
 * @param opts.agentId Chat whose goal is drawn.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Chat whose goal is drawn. */
        agentId: string;
    },
): Promise<string> {
    const agentId = String(opts.agentId ?? "");
        if (!agentId || !(await ctx.fns.jobs.canSee({ agentId }))) return "";
        const agent = (ctx.state as any).agent?.[agentId] ?? await ctx.fns.session.load({ id: agentId });
        if (!agent) return "";
        const goal: any = agent.goal;
        return ctx.fns.agent.goalBadgeDraw({ agentId, statement: goal?.statement, status: goal?.status, enabled: !!goal?.enabled });
}
