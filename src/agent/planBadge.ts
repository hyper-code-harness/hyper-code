/**
 * Draws the plan of a chat in its message box as one small element: the count of finished tasks ("2/4") that opens the to-do list.
 *
 * Use in the composer meters, beside the goal, subagents and background-jobs badges. With a plan (session.plan) it
 * is a count pill — blue while a task is being worked on, grey when the plan is paused, green when every task is
 * done; the tooltip names the plan and the current task. Without a plan it is a quiet list icon that opens an empty
 * list to write tasks into. A click opens agent.planPopup. Checks who may see the chat and reads its plan; the
 * element itself is drawn by agent.planBadgeDraw.
 * @param opts.agentId Chat whose plan is drawn.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Chat whose plan is drawn. */
        agentId: string;
    },
): Promise<string> {
    const agentId = String(opts.agentId ?? "");
        if (!agentId || !(await ctx.fns.jobs.canSee({ agentId }))) return "";
        const agent = (ctx.state as any).agent?.[agentId] ?? await ctx.fns.session.load({ id: agentId });
        const plan: any = agent?.scratchpad?.plan;
        const tasks: any[] = Array.isArray(plan?.tasks) ? plan.tasks : [];
        if (!agent) return "";
        return ctx.fns.agent.planBadgeDraw({ agentId, title: plan?.title, tasks, paused: !!plan?.pausedAt });
}
