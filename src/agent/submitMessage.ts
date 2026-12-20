/**
 * Persists one human chat turn (or queues it when the agent is busy) and schedules its agent.
 *
 * The one pipeline behind every way a person writes to an agent: the chat form (agent.acceptMessage parses the HTTP request and calls this) and server-side forms such as a canvas popup. `context` is added for the model after the person's text and is not shown in the chat; `caption` is one quiet line under the bubble saying what the message is about. A retry with the same `requestId` stores nothing twice.
 *
 * When the agent is busy (running, already has queued items, or has an unconsumed scheduled turn) and `mode` is `"auto"` (default) or `"queue"`, the message is persisted to the durable `agent_message_queue` instead of coalescing into the active turn's transcript. When `mode` is `"steer"`, the message is persisted immediately with `debounceMs: 0` and interrupts active sampling (or yields after the active tool call) so the model pivots immediately.
 * @param opts.agentId Agent that receives the turn.
 * @param opts.text What the person typed.
 * @param opts.files Files attached to the turn.
 * @param opts.committedAttachments Already-persisted uploads promoted from the queue.
 * @param opts.requestId Idempotency key of this submission; a retry with the same key is answered as a duplicate.
 * @param opts.context Text for the model only, appended after the person's text (e.g. what a form was opened on).
 * @param opts.caption One quiet line shown under the message in the chat.
 * @param opts.captionTitle Tooltip of the caption (the precise source).
 * @param opts.debounceMs Delay before the agent runs. @default the agent's, then the global debounce setting
 * @param opts.mode Delivery mode: `"auto"` queues when busy and runs immediately when idle; `"queue"` queues when busy; `"steer"` interrupts/steers immediately with zero debounce; `"immediate"` persists directly with zero debounce (used by queue dispatch). @default "auto"
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Agent that receives the turn. */
        agentId: string;
        /** What the person typed. */
        text?: string;
        /** Files attached to the turn. */
        files?: File[];
        /** Already-persisted uploads promoted from the queue. */
        committedAttachments?: types.agent.QueuedMessageAttachment[];
        /** Idempotency key of this submission; a retry with the same key is answered as a duplicate. */
        requestId?: string;
        /** Text for the model only, appended after the person's text (e.g. what a form was opened on). */
        context?: string;
        /** One quiet line shown under the message in the chat. */
        caption?: string;
        /** Tooltip of the caption (the precise source). */
        captionTitle?: string;
        /** Delay before the agent runs. @default the agent's, then the global debounce setting */
        debounceMs?: number;
        /** Delivery mode: auto, queue, steer, or immediate. @default "auto" */
        mode?: "auto" | "immediate" | "queue" | "steer";
    },
): Promise<{
    messageIdx: number;
    duplicate: boolean;
    sendAt: number | null;
    attachments: Array<{ id: string; fileName: string; mimeType: string; size: number; kind: string }>;
    queued: boolean;
    queueItemId?: string;
    steered?: boolean;
}> {
    const id = String(opts.agentId ?? "");
    const bad = (message: string) => Object.assign(new Error(message), { code: "bad_input" });
    const text = String(opts.text ?? "").trim();
    const files = (opts.files ?? []).filter(file => file instanceof File && file.size > 0);
    const committedAttachments = Array.isArray(opts.committedAttachments) ? opts.committedAttachments : [];
    if (!text && files.length === 0 && committedAttachments.length === 0) throw bad("empty input");

    const mode = opts.mode ?? "auto";
    if (mode !== "auto" && mode !== "immediate" && mode !== "queue" && mode !== "steer") {
        throw bad("invalid mode");
    }

    // Writing to an archived agent brings it back: it is on the rail again and the worker runs this turn.
    await ctx.fns.agent.unarchiveOnMessage({ id });
    const agent: any = await ctx.fns.agent.getLive({ id });
    if (!agent) throw Object.assign(new Error("agent not found"), { code: "not_found" });
    const requestId = String(opts.requestId ?? "").trim();
    if (requestId) {
        try {
            const existing = (await ctx.fns.procs.db.select({
                sql: "SELECT idx FROM messages WHERE agent_id = ? AND client_request_id = ? LIMIT 1",
                params: [id, requestId],
            })) as any[];
            if (existing.length && existing[0]?.idx != null) {
                return { messageIdx: Number(existing[0].idx), duplicate: true, sendAt: null, attachments: [], queued: false };
            }
            // Optional early dedupe; mocked DBs without client_request_id fall through to appendMessage.
        } catch {}
    }
    // `/selfcompact on|off|default` is a switch for the harness, not a message: it never reaches the model.
    const selfCompact = files.length === 0 && committedAttachments.length === 0 ? /^\/selfcompact(?:\s+(on|off|default))?\s*$/i.exec(text) : null;
    if (selfCompact) {
        const compactMode = String(selfCompact[1] ?? "").toLowerCase();
        const before = await ctx.fns.agent.selfCompactionConfig({ agentId: id });
        const enabled = compactMode === "on" ? true : compactMode === "off" ? false : compactMode === "default" ? null : !before.enabled;
        await ctx.fns.agent.setSelfCompaction({ id, enabled });
        return { messageIdx: -1, duplicate: false, sendAt: null, attachments: [], queued: false };
    }
    const context = String(opts.context ?? "").trim();

    // Determine whether the agent is busy: actively running, already holding queued items, or
    // sitting in a clean debounce window for an unconsumed user message.
    let dbBusy: any = null;
    try {
        const rows = (await ctx.fns.procs.db.select({
            sql: `SELECT run_state, next_run_at, last_error, last_processed_msg_idx,
                         EXISTS (SELECT 1 FROM agent_message_queue q WHERE q.agent_id = agents.id) AS has_queue,
                         EXISTS (SELECT 1 FROM messages m
                                 WHERE m.agent_id = agents.id AND m.role = 'user' AND m.excluded_from_cursor = 0
                                   AND m.idx > COALESCE(agents.last_processed_msg_idx, -1)) AS has_pending_user
                  FROM agents WHERE id = ?`,
            params: [id],
        })) as any[];
        dbBusy = rows?.[0] ?? null;
    } catch {
        // Unit-test harnesses with mocked DBs fall back to runtime flags on the live agent.
        dbBusy = null;
    }
    const running = dbBusy?.run_state === "running" || agent.isStreaming === true;
    const hasQueue = Boolean(dbBusy?.has_queue);
    const hasScheduledPending = dbBusy?.next_run_at != null && !dbBusy?.last_error && Boolean(dbBusy?.has_pending_user);
    const isBusy = running || hasQueue || hasScheduledPending;

    const resolvedMode: "immediate" | "queue" | "steer" =
        mode === "auto"
            ? (isBusy ? (await ctx.fns.agent.followUpMode?.({ agentId: id }) ?? "queue") : "immediate")
            : mode;

    // Queue path: preserve separate turns in FIFO order instead of merging follow-ups into the active turn.
    if (resolvedMode === "queue" && isBusy) {
        let uploads: Awaited<ReturnType<typeof ctx.fns.attachments.saveUploads>> = [];
        try { uploads = await ctx.fns.attachments.saveUploads({ agentId: id, files }); }
        catch (error: any) { throw bad(String(error?.message ?? error)); }
        if (uploads.length) await ctx.fns.attachments.commitUploads({ agentId: id, messageIdx: null, uploads });
        const queuedAttachments: types.agent.QueuedMessageAttachment[] = [
            ...committedAttachments,
            ...uploads.map(item => ({ ref: item.ref, meta: item.meta })),
        ];
        const enqueued = await ctx.fns.agent.enqueueMessage({
            agentId: id,
            text,
            ...(context ? { context } : {}),
            ...(opts.caption ? { caption: opts.caption } : {}),
            ...(opts.captionTitle ? { captionTitle: opts.captionTitle } : {}),
            ...(requestId ? { requestId } : {}),
            attachments: queuedAttachments,
        });
        if (enqueued.duplicate) {
            if (uploads.length) {
                const uploadIds = uploads.map(u => u.meta.id).filter(Boolean);
                if (uploadIds.length) {
                    await ctx.fns.procs.db.run({
                        sql: "DELETE FROM attachments WHERE agent_id = ? AND message_idx IS NULL AND id = ANY(?::text[])",
                        params: [id, uploadIds],
                    }).catch(() => undefined);
                }
            }
            return { messageIdx: -1, duplicate: true, sendAt: null, attachments: [], queued: false };
        }
        return {
            messageIdx: -1,
            duplicate: false,
            sendAt: null,
            attachments: queuedAttachments.map(item => item.meta),
            queued: true,
            ...(enqueued.item ? { queueItemId: enqueued.item.id } : {}),
        };
    }

    // What the model reads: the person's text, then the context the form attached.
    const modelText = [text, context].filter(Boolean).join("\n\n");

    let uploads: Awaited<ReturnType<typeof ctx.fns.attachments.saveUploads>> = [];
    try { uploads = await ctx.fns.attachments.saveUploads({ agentId: id, files }); }
    catch (error: any) { throw bad(String(error?.message ?? error)); }

    const allRefs: types.tools.Content[] = [
        ...committedAttachments.map(item => item.ref),
        ...uploads.map(item => item.ref),
    ];
    const allMetas = [
        ...committedAttachments.map(item => item.meta),
        ...uploads.map(item => item.meta),
    ];

    const content: types.tools.Content[] = [];
    if (modelText) content.push({ type: "text", text: modelText });
    content.push(...allRefs);
    const ts = Date.now();
    // A person wrote: a pending self-compaction sleep turn is cancelled, a running one discarded.
    await Promise.resolve().then(() => ctx.fns.agent.cancelSleep?.({ agentId: id })).catch(() => undefined);
    const userAppend = await ctx.fns.session.appendMessage({ id, message: { role: "user", content: allRefs.length ? content : modelText }, ts, ...(requestId ? { clientRequestId: requestId } : {}) });
    if (userAppend.duplicate) return { messageIdx: userAppend.idx, duplicate: true, sendAt: null, attachments: [], queued: false };
    if (uploads.length) await ctx.fns.attachments.commitUploads({ agentId: id, messageIdx: userAppend.idx, uploads });
    if (committedAttachments.length) {
        const committedIds = committedAttachments.map(item => item.meta.id).filter(Boolean);
        if (committedIds.length) {
            await ctx.fns.procs.db.run({
                sql: "UPDATE attachments SET message_idx = ? WHERE agent_id = ? AND id = ANY(?::text[])",
                params: [userAppend.idx, id, committedIds],
            });
        }
    }

    const steered = resolvedMode === "steer";
    const steeredActive = steered && isBusy;
    // The chat shows what the person typed; the context stays in the model transcript only.
    const event: any = { type: "user", text, attachments: allMetas, messageIdx: userAppend.idx, ts };
    const caption = (String(opts.caption ?? "").trim() || (steeredActive ? "steered" : "")).slice(0, 480);
    if (caption) {
        event.caption = caption;
        const title = (String(opts.captionTitle ?? "").trim() || (steeredActive ? "Steered active turn" : "")).slice(0, 700);
        if (title) event.captionTitle = title;
    }
    if (steeredActive) event.steered = true;
    // Author before rendering, so the chat shows who wrote it.
    event.actor = await ctx.fns.auth.actorId({ agentId: id }) ?? undefined;
    await ctx.fns.session.appendEvent({ id, event, ts });
    await ctx.fns.session.syncAgentState({ agent });

    // A message that arrives mid-tool-call used to vanish into the queue
    // with no acknowledgement — the "hello?" / "what is going on?" case. Say out loud that
    // it was received, what is holding the agent up, and offer the one
    // action that actually unblocks it.
    const BUSY_NOTICE_AFTER_MS = 10_000;
    if (text) {
        const runningTool = ctx.fns.tools.runs({ agentId: id })[0];
        const elapsed = runningTool ? Date.now() - runningTool.startedAt : 0;
        const alreadyToldAbout = runningTool
            ? (agent.events ?? []).some((ev: any) => ev?.type === "tool_busy" && ev?.runId === runningTool.id)
            : false;
        if (runningTool && !alreadyToldAbout && elapsed >= BUSY_NOTICE_AFTER_MS) {
            const busy: any = {
                type: "tool_busy",
                name: runningTool.name,
                subject: runningTool.subject,
                runId: runningTool.id,
                elapsedSec: Math.round(elapsed / 1000),
                timeoutMs: runningTool.timeoutMs,
                ts: Date.now(),
            };
            await ctx.fns.session.appendEvent({ id, event: busy, ts: busy.ts });
        }
    }

    // Explicit steering cancels the active provider sampling request and signals any remaining
    // unstarted tool calls in the current batch to yield so the model pivots immediately.
    if (steered) {
        if (isBusy) agent.steerRequested = true;
        if (agent.isStreaming && agent.samplingAbortController && !agent.samplingAbortController.signal.aborted) {
            // Ignore if the sampling controller already aborted concurrently.
            try { agent.samplingAbortController.abort("new_user_input"); } catch {}
        }
    }

    // Display-only observer: it runs independently and never changes the
    // execution goal, queue cursor, or transcript of this agent.
    if (text && agent.scratchpad?.goalTrackingEnabled === true && ctx.fns.agent.updateGoalSidecar) void ctx.fns.agent.updateGoalSidecar({ agent, messageIdx: userAppend.idx, userMessage: text }).catch(() => undefined);
    let debounceMs: number;
    if (steered || resolvedMode === "immediate") {
        if (steered || mode === "immediate") {
            debounceMs = 0;
        } else {
            const perAgent = await ctx.fns.settings.getNumber({ module: "ui", scopeType: "agent", scopeId: id, key: "debounceMs" });
            const declared = await ctx.fns.settings.getNumber({ module: "agent", scopeType: "global", key: "debounceMs" });
            debounceMs = opts.debounceMs != null && Number.isFinite(Number(opts.debounceMs)) ? Math.max(0, Number(opts.debounceMs)) : (perAgent ?? declared ?? 5000);
        }
    } else {
        const perAgent = await ctx.fns.settings.getNumber({ module: "ui", scopeType: "agent", scopeId: id, key: "debounceMs" });
        const declared = await ctx.fns.settings.getNumber({ module: "agent", scopeType: "global", key: "debounceMs" });
        debounceMs = opts.debounceMs != null && Number.isFinite(Number(opts.debounceMs)) ? Math.max(0, Number(opts.debounceMs)) : (perAgent ?? declared ?? 5000);
    }
    const sendAt = Date.now() + debounceMs;
    // Due at this message's sendAt, never later. A later date is an automatic
    // retry, and GREATEST kept it: a provider Retry-After of days held every new
    // message until then (cfux, 2026-12).
    await ctx.fns.procs.db.run({ sql: `UPDATE agents SET next_run_at=?, updated_at=? WHERE id=?`, params: [sendAt, Date.now(), id] });
    ctx.fns.agent.wakeWorker({});
    return {
        messageIdx: userAppend.idx,
        duplicate: false,
        sendAt,
        attachments: allMetas,
        queued: false,
        ...(steered ? { steered: true } : {}),
    };
}
