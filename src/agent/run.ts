// The agent turn loop. Tools are invoked as the provider's NATIVE function
// calls; there is no text protocol to parse, so there is no parse error to
// repair — the provider validated the envelope and ctx.fns.tools.validate
// validated the arguments before anything ran.
//
// One loop, one registry: every call goes through ctx.fns.tools.call over the
// $tool_ declarations, exactly like a call made by hand from the REPL.
//
// The loop ends on a reply with no tool calls — pure prose back to the user.
/**
 * Execute one agent turn through native tool cycles and persist its final response.
 * Use for direct turns or worker-claimed input. Successful prose and terminal HTML
 * responses asynchronously launch optional Knowledge extraction through the final
 * durable assistant index; failed, aborted and observer turns do not launch it.
 * @param opts.agent Live agent whose transcript and turn state are updated.
 * @param opts.userText User input to append unless already persisted by ingestion.
 * @param opts.userMessageAlreadyAppended Skip appending input for worker-claimed messages. @default false
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Live agent whose transcript and turn state are updated. */
        agent: types.agent.Agent;
        /** User input to append unless already persisted by ingestion. */
        userText: string;
        /** Skip appending input for worker-claimed messages. @default false */
        userMessageAlreadyAppended?: boolean;
    },
) {
    const { agent, userText } = opts;
    const agentCtx: any = Object.create(ctx);
    agentCtx.session = ctx.fns.session.forAgent({ agent });
    ctx = agentCtx;
    const ac = new AbortController();
    agent.abortController = ac;
    // One successful-turn hook shared by direct and worker runs. The cutoff is
    // the final durable assistant row, never the triggering user frontier or a
    // later MAX(idx) that could capture a concurrently arriving user message.
    const observeCompletedTurn = (messageIdx: number) => {
        // Self-compaction: close the open cleanup or schedule the sleep turn. Here, not in workerLoop: a long-lived
        // loop keeps its old closure until a restart, agent.run is looked up fresh on every turn.
        if (!ac.signal.aborted && !agent.scratchpad?.sleepFor) {
            void Promise.resolve().then(() => ctx.fns.agent.afterRunSelfCompaction?.({ agentId: agent.id })).catch((error: any) => {
                ctx.fns.procs.log.warn({ event: "agent.self-compaction.after-run-failed", agentId: agent.id, msg: String(error?.message ?? error) });
            });
        }
        if (ac.signal.aborted || agent.scratchpad?.knowledgeTrackingEnabled !== true
            || agent.scratchpad?.knowledgeSidecarFor || agent.scratchpad?.goalSidecarFor) return;
        const knowledge = (ctx.fns as any).knowledge;
        if (typeof knowledge?.updateSidecar !== 'function') return;
        // Do not hold the response/worker cursor open for extraction; absorb both
        // synchronous throws and rejected promises from the optional plugin.
        void Promise.resolve().then(() => knowledge.updateSidecar({ agent, messageIdx })).catch(() => undefined);
    };

    if (!opts.userMessageAlreadyAppended) {
        await ctx.fns.session.appendUserMessage({ id: agent.id, text: userText });
        await ctx.fns.session.syncAgentState({ agent });
    }

    agent.scratchpad ??= {};
    // A paused plan is resumed by the person's next message. Through the worker that message is already in the
    // transcript and userText is empty, so the transcript is asked: is there a message of the person (or a plan
    // start from the plan editor) the cursor has not passed yet? A job result, a trigger, a team update or another
    // agent's message (their own message types, or an `agent:` author) does not resume a plan the person stopped.
    let resumesPlan = !!String(userText ?? "").trim();
    if (agent.scratchpad.plan?.pausedAt && !resumesPlan && opts.userMessageAlreadyAppended) {
        const fresh = await ctx.fns.procs.db.select({
            sql: `SELECT 1 AS hit FROM messages m JOIN agents a ON a.id = m.agent_id
                  WHERE m.agent_id = ? AND m.role = 'user' AND m.excluded_from_cursor = 0 AND m.idx > COALESCE(a.last_processed_msg_idx, -1)
                    AND (m.message_type IS NULL OR m.message_type IN ('message', 'plan_activation'))
                    AND (m.author IS NULL OR m.author NOT LIKE 'agent:%') LIMIT 1`,
            params: [agent.id],
        }) as any[];
        resumesPlan = fresh.length > 0;
    }
    if (agent.scratchpad.plan?.pausedAt && resumesPlan) {
        const updated: any = await ctx.fns.session.mutateScratchpad({ id: agent.id, mutate: (scratchpad: Record<string, any>, now: number) => {
            const plan = scratchpad.plan;
            if (!plan?.pausedAt) return;
            plan.pausedAt = null;
            plan.pauseReason = null;
            plan.updatedAt = now;
            const active = Array.isArray(plan.tasks) ? plan.tasks.find((task: any) => task.status === 'active') : null;
            if (active && !active.activeSince) active.activeSince = now;
        } });
        agent.scratchpad = updated.scratchpad;
        ctx.fns.events.refreshAgentMeta({ agentId: agent.id, section: 'plan', reason: 'plan-resumed' });
    }
    agent.scratchpad.activeStatusLine = await ctx.fns.agent.statusLineForTurn({ agent });
    // The status line is persisted as a small cursor-excluded user row right
    // behind the message that started this run: the transcript then shows
    // exactly what the model saw, forks inherit it, and the provider prompt
    // cache keeps growing from the tail instead of being invalidated up front.
    // A retried run (provider error, cursor left in place) finds its own row
    // already at the tail and must not append a second copy.
    if (agent.scratchpad.activeStatusLine) {
        const tail = (agent.messages ?? [])[(agent.messages ?? []).length - 1];
        if (tail?.message_type !== 'status_line') {
            await ctx.fns.session.appendMessage({ id: agent.id, message: {
                role: 'user',
                content: `## Current status line\n\n${agent.scratchpad.activeStatusLine}`,
                excluded_from_cursor: true,
                message_type: 'status_line',
            } });
            await ctx.fns.session.syncAgentState({ agent });
        }
    }
    // Volatile model-visible context (bound tab, retrieved functions, plugin
    // blocks) is appended as its own cursor-excluded row, for the same reason as
    // the status line: it must not rewrite the cached bootstrap prefix. One call
    // per turn, before the first provider request. A turn still happens if it
    // fails: context the model would have liked is worth less than an answer.
    await ctx.fns.agent.syncWorldState?.({ agent })?.catch?.((error: any) => {
        ctx.fns.procs.log?.warn?.({ event: "agent.world-state.failed", msg: String(error?.message ?? error), agentId: agent.id });
        return null;
    });
    // `/name` typed by the person becomes the skill's instructions, as a row of its own next to their message.
    const expandSkills = async () => {
        await (ctx.fns as any).skills?.expandInvocations?.({ agent })?.catch?.((error: any) => {
            ctx.fns.procs.log?.warn?.({ event: "agent.skills.expand-failed", msg: String(error?.message ?? error), agentId: agent.id });
            return null;
        });
    };
    await expandSkills();
    let consumedUserIdx = -1;
    // One `turn` event per answer: written at its start, completed with the end and the totals. A message the person
    // sends mid-run (steering) closes the current turn and opens a new one right after it, so the time under it
    // counts from that message. The chat's tool rows take their time from the nearest turn above them.
    type Totals = { tools: number; errors: number; thinkMs: number; lastToolIdx?: number };
    let turn: Record<string, any> = {};
    let turnIdx = -1;
    let totals: Totals = { tools: 0, errors: 0, thinkMs: 0 };
    // The clock is a view of the turn, not part of it: a failed write costs the time under the row, never the answer.
    const turnFailed = (error: any) => ctx.fns.procs.log?.warn?.({ event: 'agent.turn-event.failed', msg: String(error?.message ?? error), agentId: agent.id });
    const openTurn = async () => {
        turn = { type: 'turn', startedAt: Date.now() };
        totals = { tools: 0, errors: 0, thinkMs: 0 };
        turnIdx = -1;
        try { turnIdx = Number((await ctx.fns.session.appendEvent({ id: agent.id, event: turn, ts: turn.startedAt }))?.idx ?? -1); }
        catch (error: any) { turnFailed(error); }
    };
    const closeTurn = async (outcome: 'ok' | 'error' | 'stopped') => {
        if (turnIdx < 0) return;
        try {
            await ctx.fns.session.replaceEventAt({ id: agent.id, idx: turnIdx, event: { ...turn, endedAt: Date.now(), ...totals, outcome } });
            ctx.fns.procs.events?.refresh?.({ topic: `agent:${agent.id}`, reason: 'turn-end' });
        } catch (error: any) {
            turnFailed(error);
        }
    };
    await openTurn();
    let outcome: 'ok' | 'error' | 'stopped' = 'ok';
    try {
        return await turnLoop();
    } catch (error) {
        outcome = ac.signal.aborted ? 'stopped' : 'error';
        throw error;
    } finally {
        await closeTurn(outcome);
    }

    function stoppedError() {
        delete agent.scratchpad.activeStatusLine;
        return Object.assign(new Error(`run aborted: ${String(ac.signal.reason ?? 'stopped_by_user')}`), { aborted: true });
    }

    async function turnLoop() {
    const MAX_TURNS = 300;
    let turns = 0;

    let goalIterations = 0;
    let lastGoalFeedback = "";
    // The goal loop is bounded by the number of continuations the person chose (goal.maxIterations) and by a
    // checker that repeats itself — not by the clock. It used to stop five minutes after the run began, the
    // agent's own work included: an agent that worked longer than that before its first answer was told
    // "deadline reached" at the very first check and never got a single continuation.
    const MAX_PLAN_STALL_ATTEMPTS = 2;
    const MAX_PROGRESS_CONTINUATIONS = 20;
    const planSnapshot = (plan: any): string => {
        if (!plan || !Array.isArray(plan.tasks)) return "";
        return JSON.stringify({
            title: String(plan.title ?? ""),
            updatedAt: Number(plan.updatedAt ?? 0),
            tasks: plan.tasks.map((task: any) => ({
                id: String(task?.id ?? ""),
                status: String(task?.status ?? ""),
                title: String(task?.title ?? ""),
                instructions: String(task?.instructions ?? ""),
            })),
        });
    };
    let executedToolCalls = 0;
    let lastPlanToolCalls = 0;
    let lastPlanState = planSnapshot(agent.scratchpad?.plan);
    const planStallAttempts: Record<string, number> = {};
    let planProgressContinuations = 0;
    const handleActivePlanContinuation = async (): Promise<"continue" | "paused" | "done"> => {
        const plan = agent.scratchpad?.plan;
        const activeTask = Array.isArray(plan?.tasks) ? plan.tasks.find((task: any) => task.status === "active") : null;
        if (!activeTask || plan.pausedAt) return "done";

        const currentPlanState = planSnapshot(plan);
        const madeProgress = executedToolCalls > lastPlanToolCalls || currentPlanState !== lastPlanState;
        lastPlanToolCalls = executedToolCalls;
        lastPlanState = currentPlanState;

        let canContinue = false;
        let pauseReason: "stall_limit" | "continuation_budget" = "stall_limit";
        if (madeProgress) {
            planStallAttempts[activeTask.id] = 0;
            if (planProgressContinuations < MAX_PROGRESS_CONTINUATIONS) {
                planProgressContinuations++;
                canContinue = true;
            } else {
                pauseReason = "continuation_budget";
            }
        } else {
            const stalls = Number(planStallAttempts[activeTask.id] ?? 0);
            if (stalls < MAX_PLAN_STALL_ATTEMPTS) {
                planStallAttempts[activeTask.id] = stalls + 1;
                canContinue = true;
            } else {
                pauseReason = "stall_limit";
            }
        }

        if (canContinue) {
            const feedback = [
                `Continue the active plan task.`,
                `Task ID: ${activeTask.id}`,
                `Title: ${activeTask.title}`,
                activeTask.instructions ? `Instructions:\n${activeTask.instructions}` : "",
                `Call session.done({ agent, id: ${JSON.stringify(activeTask.id)} }) only after the task is complete.`,
            ].filter(Boolean).join("\n\n");
            await ctx.fns.session.appendMessage({ id: agent.id, message: {
                role: "user",
                content: feedback,
                message_type: "plan_feedback",
                excluded_from_cursor: true,
            } });
            await ctx.fns.session.syncAgentState({ agent });
            return "continue";
        }

        const updated: any = await ctx.fns.session.mutateScratchpad({ id: agent.id, mutate: (scratchpad: Record<string, any>, now: number) => {
            const currentPlan = scratchpad.plan;
            if (!currentPlan || currentPlan.pausedAt) return;
            const currentActive = Array.isArray(currentPlan.tasks) ? currentPlan.tasks.find((task: any) => task.status === "active") : null;
            if (currentActive?.activeSince) {
                currentActive.elapsedMs = Math.max(0, Number(currentActive.elapsedMs ?? 0)) + Math.max(0, now - Number(currentActive.activeSince));
                currentActive.activeSince = null;
            }
            currentPlan.pausedAt = now;
            currentPlan.pauseReason = pauseReason;
            currentPlan.updatedAt = now;
        } });
        agent.scratchpad = updated.scratchpad;
        ctx.fns.events?.refreshAgentMeta?.({ agentId: agent.id, section: "plan", reason: "plan-paused" });
        if (agent.parentId) ctx.fns.events?.refreshAgentMeta?.({ agentId: String(agent.parentId), section: "team", reason: "team-plan-paused" });

        const pausedPlan = agent.scratchpad?.plan ?? plan;
        const remaining = (Array.isArray(pausedPlan?.tasks) ? pausedPlan.tasks : [])
            .filter((task: any) => task.status !== "done")
            .map((task: any) => ({
                id: String(task.id),
                title: String(task.title ?? ""),
                status: String(task.status ?? "pending"),
            }));
        const taskLabel = activeTask.title ? `"${activeTask.title}" (${activeTask.id})` : String(activeTask.id);
        const reasonText = pauseReason === "continuation_budget"
            ? `Plan paused after reaching the ${MAX_PROGRESS_CONTINUATIONS}-continuation budget for a single run while working on task ${taskLabel}.`
            : `Plan paused after ${MAX_PLAN_STALL_ATTEMPTS} consecutive responses without tool calls or plan changes on task ${taskLabel}.`;
        const remainingLines = remaining.map((task: { id: string; title: string; status: string }) => `- [${task.status}] ${task.title || task.id} (${task.id})`);
        const notice = [
            reasonText,
            remainingLines.length ? `Remaining steps:\n${remainingLines.join("\n")}` : "",
            `Send a message or click Continue in the plan to resume.`,
        ].filter(Boolean).join("\n\n");

        const pausedRow = await ctx.fns.session.appendMessage({ id: agent.id, message: {
            role: "user",
            content: notice,
            message_type: "plan_paused",
            excluded_from_cursor: true,
        } });
        await ctx.fns.session.appendEvent({ id: agent.id, event: {
            type: "plan_paused",
            reason: pauseReason,
            message: reasonText,
            taskId: String(activeTask.id),
            taskTitle: String(activeTask.title ?? ""),
            remaining,
            messageIdx: pausedRow.idx,
        } });
        await ctx.fns.session.syncAgentState({ agent });
        return "paused";
    };
    // Context size inside one run (docs: codex turn.rs, pi-mono agent-session): a long tool loop used to grow
    // until the provider refused the request, and the run died with "exceeds the context window". Between tool
    // batches the run compacts itself once the last request was large; a refused request is compacted and
    // asked again, once per overflow. The worker's token fences the compaction to this very run.
    const runToken = typeof agent.currentJobId === 'string' ? agent.currentJobId : '';
    const window = Number((ctx.fns as any).compaction?.contextWindow?.({ model: agent.model }) ?? 0);
    const OVERFLOW = /context_length_exceeded|request_too_large|prompt is too long|exceeds the context|exceeded model token limit|maximum context length/i;
    let lastPromptTokens = 0;
    let overflowRetried = false;
    const compactMidRun = async (force: boolean) => {
        if (!runToken || !(ctx.fns.agent as any).autoCompactIfNeeded) return false;
        const r = await ctx.fns.agent.autoCompactIfNeeded({ agent, runToken, force }).catch((error: any) => ({ status: 'failed', error: String(error?.message ?? error) }));
        if (r.status === 'compacted') lastPromptTokens = 0;
        return r.status === 'compacted';
    };
    while (true) {
        // Stop landed while a tool ran: the call ended "stopped by the user" and returned normally, so nothing
        // threw. Without this check the loop would ask the model once more and post its reply after the press.
        if (ac.signal.aborted) throw stoppedError();
        if (++turns > MAX_TURNS) {
            await ctx.fns.session.appendErrorEvent({ id: agent.id, error: `run hit the ${MAX_TURNS}-turn cap — closing; send a message to continue` });
            await ctx.fns.session.appendMessage({ id: agent.id, message: {
                role: 'user',
                content: `This run exceeded ${MAX_TURNS} tool cycles and was closed. Summarize where you are; the user can send a message to continue.`,
                excluded_from_cursor: true,
            } });
            await ctx.fns.session.syncAgentState({ agent });
        delete agent.scratchpad.activeStatusLine;

            return { text: '', usage: null, consumedUserIdx };
        }

        // Steering: read the frontier BEFORE refreshing the transcript, so a
        // message landing between the two gets INTO the call without being
        // counted consumed (a harmless duplicate pass beats a lost message).
        const seen = ((await ctx.fns.procs.db.select({
            sql: "SELECT COALESCE(MAX(idx), -1) AS i FROM messages WHERE agent_id = ? AND role = 'user' AND excluded_from_cursor = 0",
            params: [agent.id],
        })) as any[])[0];
        // A message that arrived during the run starts a new turn: the clock under it counts from it.
        if (turns > 1 && Number(seen?.i ?? -1) > consumedUserIdx) {
            await closeTurn('ok');
            await openTurn();
            // Fresh user guidance resets consecutive stall counts on the active task.
            for (const key of Object.keys(planStallAttempts)) delete planStallAttempts[key];
            // A message that arrived mid-run may start a skill too.
            await expandSkills();
        }
        consumedUserIdx = Math.max(consumedUserIdx, Number(seen?.i ?? -1));
        await ctx.fns.session.syncAgentState({ agent });
        // Files the person attached to the plan task in work reach the model here — the one safe moment: every tool
        // result of the previous step is written, the next request is not built yet.
        await ctx.fns.session.sendTaskAttachments?.({ agent })?.catch?.((error: any) => {
            ctx.fns.procs.log?.warn?.({ event: "agent.plan-attachments.failed", msg: String(error?.message ?? error), agentId: agent.id });
            return null;
        });
        // Project guidance is refreshed after every completed tool batch, not in
        // the cached bootstrap. The loader sends a replacement only on change.
        const instructions = await ctx.fns.workspaceInstructions?.sync?.({ agent })?.catch?.(() => {
            ctx.fns.procs.log.warn({ event: "workspace-instructions.sync-failed", agentId: agent.id });
        });
        if (instructions?.reason === "workspace-changed") continue;
        // Only a large last request is worth measuring: the check reads the whole projection.
        if (turns > 1 && lastPromptTokens >= (window ? window * 0.5 : 350_000)) await compactMidRun(false);

        // Keep the current prose in live memory for native clients. Persisting
        // every token would hammer Postgres; the final assistant event remains
        // the durable source of truth. A monotonically increasing revision lets
        // pollers replace one transient bubble without creating duplicates.
        const mobileStream = { text: "", revision: 0, startedAt: Date.now() };
        agent.scratchpad.mobileStream = mobileStream;
        const sampling = new AbortController();
        agent.samplingAbortController = sampling;
        const onRunAbort = () => sampling.abort(ac.signal.reason ?? "run_aborted");
        // A listener added to an already aborted signal never fires.
        if (ac.signal.aborted) onRunAbort(); else ac.signal.addEventListener("abort", onRunAbort, { once: true });
        let streamed: any;
        const sampledFrom = Date.now();
        try {
            streamed = await ctx.fns.llm.stream({
                agent,
                signal: sampling.signal,
                onEvent: (event: any) => {
                    if (event?.type !== "text_delta" || typeof event.delta !== "string") return;
                    mobileStream.text += event.delta;
                    mobileStream.revision++;
                },
            });
        } catch (error: any) {
            if (sampling.signal.aborted && sampling.signal.reason === "new_user_input" && !ac.signal.aborted) {
                delete agent.scratchpad.mobileStream;
                agent.samplingAbortController = null;
                ac.signal.removeEventListener("abort", onRunAbort);
                // Nothing from the interrupted partial response is persisted.
                // The next loop refreshes the durable transcript and includes
                // every user message that arrived while sampling.
                continue;
            }
            const overflow = error?.failure?.kind === 'overflow' || OVERFLOW.test(String(error?.message ?? error));
            if (overflow && !overflowRetried && !ac.signal.aborted) {
                overflowRetried = true;
                delete agent.scratchpad.mobileStream;
                await ctx.fns.session.appendErrorEvent({ id: agent.id, error: 'context window exceeded — compacting and retrying' }).catch(() => undefined);
                // Nothing of the refused request was persisted: after compaction the same step is asked again.
                if (await compactMidRun(true)) continue;
            }
            throw error;
        } finally {
            if (agent.samplingAbortController === sampling) agent.samplingAbortController = null;
            ac.signal.removeEventListener("abort", onRunAbort);
        }
        const { text, usage, finishReason, toolCalls = [] } = streamed;
        overflowRetried = false;
        lastPromptTokens = Number(usage?.prompt_tokens ?? usage?.input_tokens ?? 0) + Number(usage?.completion_tokens ?? usage?.output_tokens ?? 0);
        // How long the model took for this reply: the chat draws it as a "thinking" cell before the reply's first call.
        const thinkMs = Date.now() - sampledFrom;
        totals.thinkMs += thinkMs;
        delete agent.scratchpad.mobileStream;
        const prose = String(text ?? '');
        delete agent.scratchpad.activeGoalFeedback;

        // A reply cut off at the token limit can end mid-arguments: the JSON
        // never closed, so the call arrives as {__unparsed}. Executing that is
        // meaningless and the schema would complain about the wrong thing —
        // NOTHING runs, and the model is told what actually happened.
        if (finishReason === 'length' && toolCalls.some((c: any) => c?.args?.__unparsed !== undefined)) {
            await ctx.fns.session.appendErrorEvent({ id: agent.id, error: 'reply truncated at token limit — tool calls not executed' });
            await ctx.fns.session.appendMessage({ id: agent.id, message: {
                role: 'user',
                content: 'Your reply hit the token limit and was cut off mid-call, so NOTHING was executed. '
                    + 'Re-issue the call with a smaller payload: split a large write into several calls, '
                    + 'or produce big content with eval instead of passing it as an argument.',
                excluded_from_cursor: true,
            } });
            await ctx.fns.session.syncAgentState({ agent });
            continue;
        }
        // Cut off at the token limit before any tool call was formed (often a
        // long thinking/prose preamble to a big write): ending the run here
        // looked like the agent silently going idle. Say so and go again, a
        // few times at most so a model that always overruns cannot loop.
        if (finishReason === 'length' && toolCalls.length === 0) {
            const cuts = (agent.scratchpad.lengthCuts = Number(agent.scratchpad.lengthCuts ?? 0) + 1);
            await ctx.fns.session.appendErrorEvent({ id: agent.id, error: `reply truncated at token limit (${cuts}/3)` + (cuts >= 3 ? ' — stopping' : ' — retrying') });
            if (cuts < 3) {
                if (prose.trim()) await ctx.fns.session.appendMessage({ id: agent.id, message: { role: 'assistant', content: prose } });
                await ctx.fns.session.appendMessage({ id: agent.id, message: {
                    role: 'user',
                    content: 'Your previous reply hit the output token limit and was cut off before any tool call, so nothing was executed. '
                        + 'Continue, but keep each reply shorter: split large files into several write calls.',
                    excluded_from_cursor: true,
                } });
                await ctx.fns.session.syncAgentState({ agent });
                continue;
            }
            delete agent.scratchpad.lengthCuts;
        } else if (finishReason !== 'length') {
            delete agent.scratchpad.lengthCuts;
        }


        // The assistant turn is ONE row, carrying both what it said and what it
        // called — that pairing is what the next request replays.
        if (!prose.trim() && toolCalls.length === 0) {
            const planAction = await handleActivePlanContinuation();
            if (planAction === "continue") continue;
            delete agent.scratchpad.activeStatusLine;
            return { text: prose, usage, consumedUserIdx, ...(planAction === "paused" ? { planPaused: true } : {}) };
        }

        const append = await ctx.fns.session.appendMessage({ id: agent.id, message: {
            role: 'assistant',
            content: prose,
            tool_calls: toolCalls.length ? toolCalls : undefined,
            ...(usage ? { usage } : {}),
        } });
        await ctx.fns.session.syncAgentState({ agent });

        if (prose.trim()) {
            const activeStatus = String(agent.scratchpad?.activeStatusLine ?? "");
            const instructionIndicators = {
                statusLine: activeStatus.split("\n").find((line: string) => line.startsWith("User status line: "))?.slice("User status line: ".length) || null,
            };
            // Blocks whose picture depends on the world (svg tsx, vega-lite eval, a chart over a file) run once, now,
            // with this agent's session; the answer keeps their HTML and the chat shows that original later.
            const snapshots = await Promise.resolve().then(() => ctx.fns.markdown.snapshotFences({ source: prose })).catch(() => ({}));
            await ctx.fns.session.appendAssistantEvent({ id: agent.id, payload: {
                text: prose, usage, messageIdx: append.idx, instructionIndicators,
                ...(Object.keys(snapshots).length ? { snapshots } : {}),
            } });
            await ctx.fns.session.syncAgentState({ agent });
        }

            const goal = agent.goal;
        if (toolCalls.length === 0) {
            if (goal?.enabled && goal?.statement) {
                const check = await ctx.fns.agent.checkGoal({ agent, candidateAnswer: prose });
                const feedback = `${check.reason}\n${check.nextStep ?? ""}`.trim();
                const maxIterations = Math.max(1, Math.min(10, Number(goal.maxIterations ?? 3)));
                const withinBudget = goalIterations < maxIterations;
                const hasProgress = feedback !== lastGoalFeedback;
                const canContinue = check.status === "continue" && withinBudget && hasProgress;
                const effectiveCheck = check.status === "continue" && !canContinue ? {
                    status: "limit_reached",
                    reason: !withinBudget
                        ? `Goal continuation limit (${maxIterations}) reached. Last check: ${check.reason}`
                        : `Goal checker repeated the same feedback. Last check: ${check.reason}`,
                    nextStep: check.nextStep,
                    evidence: check.evidence,
                } : check;
                await ctx.fns.agent.recordGoalCheck({ agent, check: effectiveCheck });

                const displayIteration = canContinue ? goalIterations + 1 : Math.min(goalIterations, maxIterations);
                const label = effectiveCheck.status === "achieved"
                    ? `Goal achieved: ${effectiveCheck.reason}`
                    : effectiveCheck.status === "limit_reached"
                    ? `Goal check limit reached: ${effectiveCheck.reason}`
                    : `Goal check: ${effectiveCheck.status}. ${effectiveCheck.reason}${effectiveCheck.nextStep ? `\nNext: ${effectiveCheck.nextStep}` : ""}`;
                const feedbackRow = await ctx.fns.session.appendMessage({ id: agent.id, message: {
                    role: "user",
                    content: label,
                    message_type: "goal_feedback",
                    excluded_from_cursor: true,
                } });
                await ctx.fns.session.appendEvent({ id: agent.id, event: {
                    type: "goal_check",
                    status: effectiveCheck.status,
                    reason: effectiveCheck.reason,
                    nextStep: effectiveCheck.nextStep ?? null,
                    iteration: displayIteration,
                    maxIterations,
                    messageIdx: feedbackRow.idx,
                } });
                await ctx.fns.session.syncAgentState({ agent });

                if (canContinue) {
                    goalIterations++;
                    lastGoalFeedback = feedback;
                    continue;
                }
            }

            const planAction = await handleActivePlanContinuation();
            if (planAction === "continue") continue;

            delete agent.scratchpad.activeStatusLine;
            observeCompletedTurn(append.idx);
            return { text: prose, usage, consumedUserIdx, ...(planAction === "paused" ? { planPaused: true } : {}) };
        }

        // Every answer row is written NOW, empty, right after the call it
        // belongs to — before a single tool runs. A call with no result is a
        // transcript every provider rejects, and a run can die mid-flight (a
        // restart, a kill, a sleeping machine); with the row already in place
        // the worst case is an honest "interrupted", not an agent that can
        // never speak again because its own history is malformed.
        const pending: Record<string, number> = {};
        for (const call of toolCalls) {
            const row = await ctx.fns.session.appendMessage({ id: agent.id, message: {
                role: 'tool',
                content: `(${call.name} is running — interrupted before it reported back)`,
                tool_call_id: call.id,
                excluded_from_cursor: true,
            } });
            pending[call.id] = row.idx;
        }
        await ctx.fns.session.syncAgentState({ agent });

        // Calls in one reply are independent by construction — no protocol lets
        // a later call read an earlier one's result — so a failure does not
        // invalidate its neighbours. Each is executed and its row filled in.
        // A terminal payload is only acted on AFTER every tool-result row is
        // filled, preserving the provider's native tool-call transcript.
        let terminal: { type: 'html'; html: string; text: string } | undefined;
        for (const call of toolCalls) {
            // After Stop the rest of the reply's calls do not start; each row says why.
            if (ac.signal.aborted) {
                await ctx.fns.session.updateMessageContent({ id: agent.id, idx: pending[call.id]!, content: `(${call.name} not run — stopped by the user)` });
                continue;
            }
            const r = await ctx.fns.tools.call({ name: call.name, args: call.args, agent });
            totals.tools++;
            executedToolCalls++;
            if (r.isError) totals.errors++;
            const { content: output, result_ref } = await ctx.fns.agent.stashResult({ agent, output: r.output, kind: call.name, inlineLimit: r.inlineLimit });

            // Events store data, never rendered markup. renderEventHtml builds
            // the current view on every read, so renderer improvements apply to
            // old calls too (including edit diff cards).
            const toolEvent = (await ctx.fns.session.appendToolCallEvent({ id: agent.id, payload: {
                name: call.name, args: call.args, result: output, result_ref,
                isError: r.isError,
                messageIdx: append.idx,
                ...(call === toolCalls[0] ? { thinkMs } : {}),
            } })) as { idx?: number } | undefined;
            if (toolEvent?.idx != null) totals.lastToolIdx = toolEvent.idx;

            await ctx.fns.session.updateMessageContent({
                id: agent.id,
                idx: pending[call.id]!,
                content: r.content?.length ? [{ type: 'text', text: output }, ...r.content] : output,
                result_ref,
            });
            if (!r.isError && r.terminal?.type === 'html') terminal = r.terminal;
        }
        await ctx.fns.session.syncAgentState({ agent });

        if (terminal) {
            const text = terminal.text.trim() || 'HTML response';
            const html = ctx.fns.agent.sanitizeHtmlBody({ html: terminal.html });
            const final = await ctx.fns.session.appendMessage({ id: agent.id, message: {
                role: 'assistant',
                content: text,
            } });
            const activeStatus = String(agent.scratchpad?.activeStatusLine ?? '');
            const instructionIndicators = {
                statusLine: activeStatus.split('\n').find((line: string) => line.startsWith('User status line: '))?.slice('User status line: '.length) || null,
            };
            await ctx.fns.session.appendAssistantEvent({ id: agent.id, payload: {
                // respondHtml: the HTML is the answer itself and cannot be rebuilt from text, so it is stored.
                text, html, terminal: true, usage, messageIdx: final.idx, instructionIndicators,
            } });
            await ctx.fns.session.syncAgentState({ agent });
            delete agent.scratchpad.activeStatusLine;
            observeCompletedTurn(final.idx);
            return { text, html, usage, consumedUserIdx, terminal: true };
        }
    }
    }
}
