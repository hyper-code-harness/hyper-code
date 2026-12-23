/**
 * Create a child inheriting its parent's transcript up to offset and its knowledge, never its work in progress.
 *
 * The child gets the parent's durable scratchpad (compaction, self-compaction, world state, workspace
 * instructions, agent notes) without the keys in NOT_INHERITED: plan, goal, parking, delegation and sidecar
 * marks. A copied active plan would make the child run the parent's task by itself. withPlan copies the plan
 * paused (pauseReason "fork"), so it shows and can be edited but starts only on a person's Continue.
 * @param opts.id Agent identifier.
 * @param opts.title Human-readable title.
 * @param opts.offset Number of parent messages inherited by the child.
 * @param opts.visibility Child listing policy. @default nav
 * @param opts.withPlan Copy the parent's plan, paused. @default false
 */
export default async function (ctx: Context, _session: Session | null, opts: {
        /** Agent identifier. */
id: string;
        /** Human-readable title. */
title?: string;
        /** Number of parent messages inherited by the child. */
offset?: number;
        /** Child listing policy. User-created forks normally keep the default nav. @default nav */
visibility?: "nav" | "team" | "hidden";
        /** Copy the parent's plan, paused (pauseReason "fork"); it never runs by itself. @default false */
withPlan?: boolean }): Promise<types.agent.Agent> {
    const { id } = opts;
    const parent = (ctx.state as any).agent?.[id] ?? (await ctx.fns.session.load({ id }));
    if (!parent) throw new Error(`agent not found: ${id}`);
    const full = await ctx.fns.session.getFullMessages({ id });
    const fullCount = full.length;
    // Project and meta shape the system prompt (project prompts, agent.basePrompt): a fork keeps both, so its
    // prompt equals the parent's and the first request reads the parent's prompt cache.
    const projectId = (((await ctx.fns.procs.db.select({ sql: "SELECT project_id FROM agents WHERE id = ?", params: [id] }).catch(() => [])) as any[])[0]?.project_id) ?? null;
    const agent = await ctx.fns.agent.start({
        model: parent.model,
        systemPrompt: parent.systemPrompt,
        systemPromptName: parent.systemPromptName,
        systemPromptCore: parent.systemPromptCore,
        tools: parent.tools,
        title: opts.title ?? (parent.title ? `${parent.title} (fork)` : ""),
        workspaceDir: parent.workspaceDir,
        workspaceHost: parent.workspaceHost,
        parentId: parent.id,
        visibility: opts.visibility ?? "nav",
        forkOffset: opts.offset ?? fullCount,
        ...(parent.meta ? { meta: parent.meta } : {}),
        ...(projectId ? { projectId: String(projectId) } : {}),
    });
    // Knowledge comes along, work in progress does not (NOT_INHERITED).
    const durableScratchpad: Record<string, any> = {};
    for (const [key, value] of Object.entries(parent.scratchpad ?? {})) if (!NOT_INHERITED.has(key)) durableScratchpad[key] = value;
    agent.scratchpad = JSON.parse(JSON.stringify(durableScratchpad));
    if (opts.withPlan && parent.scratchpad?.plan) {
        const plan = JSON.parse(JSON.stringify(parent.scratchpad.plan));
        const now = Date.now();
        for (const task of Array.isArray(plan.tasks) ? plan.tasks : []) {
            if (task?.status === "active" && task.activeSince) {
                task.elapsedMs = Math.max(0, Number(task.elapsedMs ?? 0));
                task.activeSince = null;
            }
        }
        plan.pausedAt = now;
        plan.pauseReason = "fork";
        plan.pauseNote = null;
        plan.updatedAt = now;
        agent.scratchpad.plan = plan;
    }
    // Files attached to the plan's tasks come along with the plan. One the parent already handed to the model counts
    // as handed over only if that message is inherited too: a fork from an earlier point must get the file again.
    const planTasks: any[] = Array.isArray(agent.scratchpad.plan?.tasks) ? agent.scratchpad.plan.tasks : [];
    if (planTasks.some(task => (Array.isArray(task?.attachments) ? task.attachments : []).some((file: any) => file?.sentAt))) {
        const inherited = new Set<string>();
        for (const message of full.slice(0, opts.offset ?? fullCount))
            for (const part of Array.isArray((message as any)?.content) ? (message as any).content : [])
                if (part?.attachmentId) inherited.add(String(part.attachmentId));
        for (const task of planTasks)
            for (const file of Array.isArray(task?.attachments) ? task.attachments : [])
                if (file?.sentAt && !inherited.has(String(file.attachmentId))) delete file.sentAt;
    }
    await ctx.fns.session.save({ agent });
    await ctx.fns.events.emitAgentsChanged({ agentId: agent.id, reason: "fork" });
    return agent;
}

/** Scratchpad keys that are one agent's own work in progress, never copied to a fork. */
const NOT_INHERITED = new Set([
    "plan", "planHistory", "goal", "goalSidecar", "parked", "delegation", "delegateTask", "sharedAgentTask",
    "sleepFor", "side", "imagesAsk", "knowledgeSidecarFor", "goalSidecarFor", "activeStatusLine", "results", "resultSeq",
]);
