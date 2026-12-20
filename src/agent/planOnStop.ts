/**
 * Decide what a run does when the model stops while a plan task is still active
 *
 * Use at every point where agent.run would end a turn: a text reply, an empty reply, a published HTML answer. The agent, not the runtime, judges its own progress, so the only question here is whether it may stop: with no active task or a paused plan it may; with a wait it started (a running background job, a one-shot wake or watch, an open form, a delegated helper that is still alive) it may; otherwise it is reminded to keep working or to close the task explicitly with session.done, session.skip or session.pausePlan. After 20 reminders about one task the answer is "pause", a safety net against a model that ignores them; closing a task starts the count again. Reads the stored plan, changes nothing.
 * @param opts.agent Agent whose run is about to stop.
 * @param opts.reminders Reminders already sent in this run about remindedTaskId. @default 0 @minimum 0
 * @param opts.remindedTaskId Task those reminders were about; another active task starts the count again.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose run is about to stop. */
        agent: types.agent.Agent;
        /** Reminders already sent in this run about remindedTaskId. @default 0 @minimum 0 */
        reminders?: number;
        /** Task those reminders were about; another active task starts the count again. */
        remindedTaskId?: string | null;
    },
): Promise<
    | { action: "none"; why: "no-task" | "paused" | "waiting"; waitingOn?: "job" | "input" | "helper"; pausedBy?: "agent" | "limit" | "user" }
    | { action: "remind"; task: { id: string; title: string }; reminder: number; text: string }
    | { action: "pause"; task: { id: string; title: string }; limit: number }
> {
    const agent = opts.agent;
    const rows = await ctx.fns.procs.db.select({ sql: "SELECT scratchpad FROM agents WHERE id = ?", params: [agent.id] }) as any[];
    let scratchpad: any = agent.scratchpad ?? {};
    try { if (rows[0]?.scratchpad) scratchpad = JSON.parse(String(rows[0].scratchpad)); } catch { /* keep the live copy */ }
    // A sleep turn and the knowledge and goal sidecars are forks that carry the parent's plan; the plan is not theirs.
    if (scratchpad.sleepFor || scratchpad.knowledgeSidecarFor || scratchpad.goalSidecarFor) return { action: "none", why: "no-task" };
    const plan = scratchpad.plan;
    const active = Array.isArray(plan?.tasks) ? plan.tasks.find((task: any) => task?.status === "active") : null;
    if (!active) return { action: "none", why: "no-task" };
    if (plan.pausedAt) return { action: "none", why: "paused", pausedBy: plan.pauseReason === "agent" || plan.pauseReason === "limit" ? plan.pauseReason : "user" };

    // A wait is something that will wake this agent by itself. Recurring schedules, subscriptions and
    // self-compaction never count: they exist whether or not the agent works on the task.
    const oneShot = `j.status = 'running' AND ((j.kind = 'exec' AND j.runner IN ('bash', 'attached'))
        OR (j.kind = 'schedule' AND (j.runner = 'at' OR (j.runner = 'watch' AND COALESCE(j.spec->>'mode', 'once') <> 'edge'))))`;
    const has = async (sql: string, params: any[]) => ((await ctx.fns.procs.db.select({ sql, params })) as any[]).length > 0;
    if (await has(`SELECT 1 FROM jobs j WHERE j.agent_id = ? AND ${oneShot} LIMIT 1`, [agent.id])) return { action: "none", why: "waiting", waitingOn: "job" };
    // Forms and helpers are counted from the start of this task: a form nobody answered last week and a helper
    // that died long ago are not what this stop is waiting for.
    const since = Number(active.startedAt ?? plan.createdAt ?? 0) || 0;
    const openInput = "i.state IN ('open', 'processing') AND i.created_at >= ?";
    if (await has(`SELECT 1 FROM inputs i WHERE i.agent_id = ? AND ${openInput} LIMIT 1`, [agent.id, since])) return { action: "none", why: "waiting", waitingOn: "input" };
    const helpers = await ctx.fns.procs.db.select({
        sql: `SELECT c.scratchpad FROM agents c
              WHERE c.parent_id = ? AND c.visibility = 'team' AND c.archived_at IS NULL
                AND (c.run_state <> 'idle' OR c.next_run_at IS NOT NULL
                     OR EXISTS (SELECT 1 FROM jobs j WHERE j.agent_id = c.id AND ${oneShot})
                     OR EXISTS (SELECT 1 FROM inputs i WHERE i.agent_id = c.id AND ${openInput}))
              LIMIT 50`,
        params: [agent.id, since],
    }) as any[];
    const working = helpers.some((row: any) => {
        try { const s = JSON.parse(String(row.scratchpad || "{}")); return (s.delegation ?? s.delegateTask)?.status === "working"; } catch { return false; }
    });
    if (working) return { action: "none", why: "waiting", waitingOn: "helper" };

    const task = { id: String(active.id), title: String(active.title ?? "") };
    // The count belongs to one task: an agent that closes tasks and reports in between is working, not stuck.
    const sameTask = opts.remindedTaskId == null || String(opts.remindedTaskId) === task.id;
    const sent = sameTask ? Math.max(0, Math.floor(Number(opts.reminders ?? 0)) || 0) : 0;
    if (sent >= LIMIT) return { action: "pause", task, limit: LIMIT };
    const id = JSON.stringify(task.id);
    const text = [
        `[plan] You stopped, but plan task ${JSON.stringify(task.title || task.id)} (id: ${task.id}) is still active. Reminder ${sent + 1} of ${LIMIT}.`,
        sent === 0 && active.instructions ? `Task instructions:\n${String(active.instructions)}` : "",
        [
            "Do one of these now:",
            "- keep working on the task;",
            `- it is finished: session.done({ agent, id: ${id} })`,
            `- it is not needed or cannot be done: session.skip({ agent, id: ${id}, reason: "..." })`,
            `- you are stuck or need the person: session.pausePlan({ agent, reason: "..." }), then say what blocks you`,
            "- you are waiting for something: start the wait first (a background job, agent.wake, agent.watch, input.request), then stop.",
        ].join("\n"),
        `After ${LIMIT} reminders about one task the plan is paused automatically.`,
    ].filter(Boolean).join("\n\n");
    return { action: "remind", task, reminder: sent + 1, text };
}

// Reminders about one task in one run before the runtime pauses the plan itself. A safety net, not a progress meter.
const LIMIT = 20;
