/**
 * Close a plan task without doing it and say why
 *
 * Use from the agent when a task turned out to be unnecessary or impossible, instead of calling session.done on work that was not done or leaving the task open. The task gets status "skipped" with the reason, shown struck through in the plan; skipping the active task makes the next queued one active, skipping a queued one leaves the rest as it is. A delegated helper's parent is told. Fails on a task that is already done; skipping a skipped task again changes nothing.
 * @param opts.agent Agent that owns the plan; defaults to the current session agent.
 * @param opts.id Plan task id to skip: the active task or one still queued.
 * @param opts.reason Why the task is not done, in the person's language; shown in the plan.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Agent that owns the plan; defaults to the current session agent. */
        agent?: types.agent.Agent;
        /** Plan task id to skip: the active task or one still queued. */
        id: string;
        /** Why the task is not done, in the person's language; shown in the plan. */
        reason: string;
    },
): Promise<{
    ok: true;
    alreadySkipped: boolean;
    skipped: { id: string; title: string; reason: string };
    next: { id: string; title: string; instructions: string } | null;
    complete: boolean;
    progress: { done: number; skipped: number; total: number };
}> {
    const agent = opts.agent ?? (session as any)?.agent;
    if (!agent?.id) throw new Error("skip: agent is required");
    const id = String(opts.id ?? "").trim();
    if (!id) throw new Error("skip: id is required");
    const reason = String(opts.reason ?? "").trim().slice(0, 2000);
    if (!reason) throw new Error("skip: reason is required — say why the task is not done");

    const updated: any = await ctx.fns.session.mutateScratchpad({ id: agent.id, mutate: (scratchpad: Record<string, any>, now: number) => {
        const plan = scratchpad.plan;
        if (!plan || !Array.isArray(plan.tasks)) throw new Error("skip: no active plan");
        const task = plan.tasks.find((item: any) => item?.id === id);
        if (!task) throw new Error(`skip: unknown task id "${id}"`);
        const alreadySkipped = task.status === "skipped";
        if (!alreadySkipped) {
            if (task.status === "done") throw new Error(`skip: task "${id}" is already done`);
            const wasActive = task.status === "active";
            if (task.activeSince) task.elapsedMs = Math.max(0, Number(task.elapsedMs ?? 0)) + Math.max(0, now - Number(task.activeSince));
            task.activeSince = null;
            task.completedAt = now;
            task.status = "skipped";
            task.skipReason = reason;
            // The work moves on only when the task in hand was the one skipped.
            if (wasActive) { plan.pausedAt = null; plan.pauseReason = null; plan.pauseNote = null; }
        }
        let next = plan.tasks.find((item: any) => item.status === "active");
        if (!next) {
            next = plan.tasks.find((item: any) => item.status === "pending");
            if (next) {
                next.status = "active";
                next.startedAt ??= now;
                next.activeSince = plan.pausedAt ? null : now;
            }
        }
        plan.updatedAt = now;
        return {
            alreadySkipped,
            skipped: { id: String(task.id), title: String(task.title ?? ""), reason: String(task.skipReason ?? reason) },
            next: next ? { id: String(next.id), title: String(next.title ?? ""), instructions: String(next.instructions ?? "") } : null,
            complete: !next,
            progress: {
                done: plan.tasks.filter((item: any) => item.status === "done").length,
                skipped: plan.tasks.filter((item: any) => item.status === "skipped").length,
                total: plan.tasks.length,
            },
        };
    } });
    agent.scratchpad = updated.scratchpad;
    const result = updated.result;
    ctx.fns.events?.refreshAgentMeta?.({ agentId: agent.id, section: "plan", reason: "plan-skip" });
    if (!result.alreadySkipped) {
        await ctx.fns.session.appendEvent({ id: agent.id, event: { type: "plan_task_skipped", taskId: result.skipped.id, taskTitle: result.skipped.title, reason: result.skipped.reason } as any });
        if (agent.parentId && (agent.scratchpad?.delegation || agent.scratchpad?.delegateTask)) {
            await ctx.fns.agent.steer({
                from: agent, event: "task.completed", taskId: result.skipped.id, taskTitle: result.skipped.title,
                summary: `Skipped plan task "${result.skipped.title || result.skipped.id}": ${result.skipped.reason}`,
            });
        }
    }
    if (agent.parentId) ctx.fns.events?.refreshAgentMeta?.({ agentId: String(agent.parentId), section: "team", reason: "team-plan-skip" });
    return { ok: true, ...result };
}
