/**
 * Pause the plan because the agent cannot go on with its active task
 *
 * Use from the agent when it is stuck, needs the person, or waits for something no job, wake, watch or form covers: the plan stops, the task's timer freezes, the chat shows a card with the reason and the steps that remain, and a delegated helper's parent is told it is blocked. The next message of the person or Continue in the plan resumes it. Does nothing when the plan is already paused or, with taskId, when another task became active meanwhile. The card is an interface event; no message is added to the model's history.
 * @param opts.agent Agent that owns the plan; defaults to the current session agent.
 * @param opts.reason What blocks the work, in the person's language; shown in the card.
 * @param opts.by Who paused: the agent itself, or the runtime after its reminder limit. @default "agent"
 * @param opts.taskId Pause only while this task is still the active one.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Agent that owns the plan; defaults to the current session agent. */
        agent?: types.agent.Agent;
        /** What blocks the work, in the person's language; shown in the card. */
        reason: string;
        /** Who paused: the agent itself, or the runtime after its reminder limit. @default "agent" */
        by?: "agent" | "limit";
        /** Pause only while this task is still the active one. */
        taskId?: string;
    },
): Promise<{ ok: true; paused: boolean; why?: "already-paused" | "no-active-task" | "task-changed"; task?: { id: string; title: string }; remaining?: Array<{ id: string; title: string; status: string }> }> {
    const agent = opts.agent ?? (session as any)?.agent;
    if (!agent?.id) throw new Error("pausePlan: agent is required");
    const reason = String(opts.reason ?? "").trim().slice(0, 2000);
    if (!reason) throw new Error("pausePlan: reason is required — say what blocks the work");
    const by = opts.by === "limit" ? "limit" : "agent";

    const updated: any = await ctx.fns.session.mutateScratchpad({ id: agent.id, mutate: (scratchpad: Record<string, any>, now: number) => {
        const plan = scratchpad.plan;
        if (!plan || !Array.isArray(plan.tasks)) throw new Error("pausePlan: this chat has no plan");
        if (plan.pausedAt) return { paused: false, why: "already-paused" };
        const active = plan.tasks.find((task: any) => task?.status === "active");
        if (!active) return { paused: false, why: "no-active-task" };
        // The caller decided on one task; if it was closed meanwhile the decision is void.
        if (opts.taskId != null && String(active.id) !== String(opts.taskId)) return { paused: false, why: "task-changed" };
        if (active.activeSince) active.elapsedMs = Math.max(0, Number(active.elapsedMs ?? 0)) + Math.max(0, now - Number(active.activeSince));
        active.activeSince = null;
        plan.pausedAt = now;
        plan.pauseReason = by;
        plan.pauseNote = reason;
        plan.updatedAt = now;
        return {
            paused: true,
            task: { id: String(active.id), title: String(active.title ?? "") },
            remaining: plan.tasks.filter((task: any) => task.status === "active" || task.status === "pending")
                .map((task: any) => ({ id: String(task.id), title: String(task.title ?? ""), status: String(task.status) })),
        };
    } });
    const result = updated.result;
    if (!result.paused) return { ok: true, paused: false, why: result.why };
    agent.scratchpad = updated.scratchpad;
    // Only after the pause is stored: a card for a pause that did not happen would name the wrong task.
    await ctx.fns.session.appendEvent({ id: agent.id, event: { type: "plan_paused", by, reason, taskId: result.task.id, taskTitle: result.task.title, remaining: result.remaining } as any });
    ctx.fns.events?.refreshAgentMeta?.({ agentId: agent.id, section: "plan", reason: "plan-paused" });
    if (agent.parentId) {
        ctx.fns.events?.refreshAgentMeta?.({ agentId: String(agent.parentId), section: "team", reason: "team-plan-paused" });
        // A helper that stopped must not leave its parent waiting for a result that will not come.
        if (agent.scratchpad?.delegation || agent.scratchpad?.delegateTask) {
            await ctx.fns.agent.steer({ from: agent, event: "blocked", taskId: result.task.id, taskTitle: result.task.title, summary: `Plan paused on task "${result.task.title || result.task.id}": ${reason}` });
        }
    }
    return { ok: true, paused: true, task: result.task, remaining: result.remaining };
}
