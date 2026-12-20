/**
 * Persists one human chat turn and schedules its agent, from server code.
 *
 * The one pipeline behind every way a person writes to an agent: the chat form (agent.acceptMessage parses the HTTP request and calls this) and server-side forms such as a canvas popup. `context` is added for the model after the person's text and is not shown in the chat; `caption` is one quiet line under the bubble saying what the message is about. A retry with the same `requestId` stores nothing twice. The agent runs after the debounce even when an automatic retry was scheduled later.
 * @param opts.agentId Agent that receives the turn.
 * @param opts.text What the person typed.
 * @param opts.files Files attached to the turn.
 * @param opts.requestId Idempotency key of this submission; a retry with the same key is answered as a duplicate.
 * @param opts.context Text for the model only, appended after the person's text (e.g. what a form was opened on).
 * @param opts.caption One quiet line shown under the message in the chat.
 * @param opts.captionTitle Tooltip of the caption (the precise source).
 * @param opts.debounceMs Delay before the agent runs. @default the agent's, then the global debounce setting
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
    },
): Promise<{ messageIdx: number; duplicate: boolean; sendAt: number | null; attachments: Array<{ id: string; fileName: string; mimeType: string; size: number; kind: string }>; sideAgentId?: string }> {
    const id = String(opts.agentId ?? "");
    const bad = (message: string) => Object.assign(new Error(message), { code: "bad_input" });
    const text = String(opts.text ?? "").trim();
    const files = (opts.files ?? []).filter(file => file instanceof File && file.size > 0);
    if (!text && files.length === 0) throw bad("empty input");

    // Writing to an archived agent brings it back: it is on the rail again and the worker runs this turn.
    await ctx.fns.agent.unarchiveOnMessage({ id });
    const agent: any = await ctx.fns.agent.getLive({ id });
    if (!agent) throw Object.assign(new Error("agent not found"), { code: "not_found" });
    const requestId = String(opts.requestId ?? "").trim();
    // `/selfcompact on|off|default` is a switch for the harness, not a message: it never reaches the model.
    const selfCompact = files.length === 0 ? /^\/selfcompact(?:\s+(on|off|default))?\s*$/i.exec(text) : null;
    if (selfCompact) {
        const mode = String(selfCompact[1] ?? "").toLowerCase();
        const before = await ctx.fns.agent.selfCompactionConfig({ agentId: id });
        const enabled = mode === "on" ? true : mode === "off" ? false : mode === "default" ? null : !before.enabled;
        await ctx.fns.agent.setSelfCompaction({ id, enabled });
        return { messageIdx: -1, duplicate: false, sendAt: null, attachments: [] };
    }
    // `/side [question]` and `/btw [question]` branch a hidden side chat on the canvas without touching this transcript.
    const sideCmd = files.length === 0 ? /^\/(?:side|btw)(?:\s+([\s\S]+))?$/i.exec(text) : null;
    if (sideCmd) {
        const question = String(sideCmd[1] ?? "").trim();
        const out = await ctx.fns.agent.startSide({ id, ...(question ? { question } : {}) });
        return { messageIdx: -1, duplicate: false, sendAt: null, attachments: [], sideAgentId: out.agent.id };
    }
    const context = String(opts.context ?? "").trim();
    // What the model reads: the person's text, then the context the form attached.
    const modelText = [text, context].filter(Boolean).join("\n\n");

    let uploads: Awaited<ReturnType<typeof ctx.fns.attachments.saveUploads>> = [];
    try { uploads = await ctx.fns.attachments.saveUploads({ agentId: id, files }); }
    catch (error: any) { throw bad(String(error?.message ?? error)); }

    const content: types.tools.Content[] = [];
    if (modelText) content.push({ type: "text", text: modelText });
    content.push(...uploads.map(item => item.ref));
    const ts = Date.now();
    // A person wrote: a pending self-compaction sleep turn is cancelled, a running one discarded.
    await Promise.resolve().then(() => ctx.fns.agent.cancelSleep?.({ agentId: id })).catch(() => undefined);
    const userAppend = await ctx.fns.session.appendMessage({ id, message: { role: "user", content: uploads.length ? content : modelText }, ts, ...(requestId ? { clientRequestId: requestId } : {}) });
    if (userAppend.duplicate) return { messageIdx: userAppend.idx, duplicate: true, sendAt: null, attachments: [] };
    if (uploads.length) await ctx.fns.attachments.commitUploads({ agentId: id, messageIdx: userAppend.idx, uploads });
    // The chat shows what the person typed; the context stays in the model transcript only.
    const event: any = { type: "user", text, attachments: uploads.map(item => item.meta), messageIdx: userAppend.idx, ts };
    const caption = String(opts.caption ?? "").trim().slice(0, 480);
    if (caption) {
        event.caption = caption;
        const title = String(opts.captionTitle ?? "").trim().slice(0, 700);
        if (title) event.captionTitle = title;
    }
    // Author before rendering, so the chat shows who wrote it.
    event.actor = await ctx.fns.auth.actorId({ agentId: id }) ?? undefined;
    await ctx.fns.session.appendEvent({ id, event, ts });
    await ctx.fns.session.syncAgentState({ agent });

    // A message that arrives mid-tool-call used to vanish into the queue
    // with no acknowledgement — the "hello?" / "what is going on?" case. Say out loud that
    // it was received, what is holding the agent up, and offer the one
    // action that actually unblocks it.
    //
    // Only for calls already slow enough to be worth explaining: a card
    // saying "busy: eval has been running for 1 s" is noise, and noise is what trained the
    // user to stop reading these in the first place.
    //
    // Once per call, not once per message: someone who writes "hello?" and then
    // "any update?" gets the same answer twice, and a column of identical
    // cards reads as the UI being stuck too. The first card stays true for
    // as long as the call runs — it has a live timer and a working Stop
    // button — so repeating it adds nothing but noise.
    const BUSY_NOTICE_AFTER_MS = 10_000;
    if (text) {
        const running = ctx.fns.tools.runs({ agentId: id })[0];
        const elapsed = running ? Date.now() - running.startedAt : 0;
        const alreadyToldAbout = running
            ? (agent.events ?? []).some((ev: any) => ev?.type === "tool_busy" && ev?.runId === running.id)
            : false;
        if (running && !alreadyToldAbout && elapsed >= BUSY_NOTICE_AFTER_MS) {
            const busy: any = {
                type: "tool_busy",
                name: running.name,
                subject: running.subject,
                runId: running.id,
                elapsedSec: Math.round(elapsed / 1000),
                timeoutMs: running.timeoutMs,
                ts: Date.now(),
            };
            await ctx.fns.session.appendEvent({ id, event: busy, ts: busy.ts });
        }
    }

    // Instant steering cancels only the active provider request. The durable
    // run and worker lease continue; agent.run refreshes history and samples
    // again. Tool execution has no sampling controller, so tools finish at
    // their safe boundary before the new input is consumed.
    if (agent.isStreaming && agent.samplingAbortController && !agent.samplingAbortController.signal.aborted) {
        // Best-effort abort: the provider request may already have settled.
        try { agent.samplingAbortController.abort("new_user_input"); } catch {}
    }

    // Display-only observer: it runs independently and never changes the
    // execution goal, queue cursor, or transcript of this agent.
    if (text && agent.scratchpad?.goalTrackingEnabled === true && ctx.fns.agent.updateGoalSidecar) void ctx.fns.agent.updateGoalSidecar({ agent, messageIdx: userAppend.idx, userMessage: text }).catch(() => undefined);
    const perAgent = await ctx.fns.settings.getNumber({ module: "ui", scopeType: "agent", scopeId: id, key: "debounceMs" });
    const declared = await ctx.fns.settings.getNumber({ module: "agent", scopeType: "global", key: "debounceMs" });
    const debounceMs = opts.debounceMs != null && Number.isFinite(Number(opts.debounceMs)) ? Math.max(0, Number(opts.debounceMs)) : (perAgent ?? declared ?? 5000);
    const sendAt = Date.now() + debounceMs;
    // Due at this message's sendAt, never later. A later date is an automatic
    // retry, and GREATEST kept it: a provider Retry-After of days held every new
    // message until then (cfux, 2026-12). Debounce still holds — each later
    // message moves the window forward to its own sendAt.
    await ctx.fns.procs.db.run({ sql: `UPDATE agents SET next_run_at=?, updated_at=? WHERE id=?`, params: [sendAt, Date.now(), id] });
    ctx.fns.agent.wakeWorker({});
    return { messageIdx: userAppend.idx, duplicate: false, sendAt, attachments: uploads.map(item => item.meta) };
}
