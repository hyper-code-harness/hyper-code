/**
 * Fork a session strictly before a user message, submit an edited prompt on the new fork,
 * and link the original and forked sessions in a shared message branch group.
 *
 * The source session remains completely untouched. Clones agent configuration,
 * prefix messages (`idx < targetIdx`), and prefix UI events before the edited turn,
 * submits the replacement text through `agent.submitMessage`, and persists chronological
 * branch membership in `message_branches`.
 * @param opts.id Source agent identifier.
 * @param opts.idx DB message index of the user message being edited.
 * @param opts.text Replacement prompt text (must be non-empty after trimming).
 * @param opts.requestId Optional idempotency key forwarded to `agent.submitMessage`.
 * @param opts.debounceMs Optional scheduling delay forwarded to `agent.submitMessage`.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Source agent identifier. */
        id: string;
        /** DB message index of the user message being edited. */
        idx: number;
        /** Replacement prompt text. */
        text: string;
        /** Optional idempotency key forwarded to `agent.submitMessage`. */
        requestId?: string;
        /** Optional scheduling delay forwarded to `agent.submitMessage`. */
        debounceMs?: number;
    },
): Promise<{ agent: types.agent.Agent; messageIdx: number; groupId: string; url: string }> {
    const id = String(opts.id ?? "");
    const idx = Number(opts.idx);
    const bad = (message: string) => Object.assign(new Error(message), { code: "bad_input" });
    const notFound = (message: string) => Object.assign(new Error(message), { code: "not_found" });

    if (!Number.isInteger(idx) || idx < 0) throw bad("invalid message index");
    const trimmed = String(opts.text ?? "").trim();
    if (!trimmed) throw bad("empty input");

    const source = (ctx.state as any).agent?.[id] ?? await ctx.fns.session.load({ id });
    if (!source) throw notFound("agent not found");

    const targetRows = (await ctx.fns.procs.db.select({
        sql: "SELECT idx, role, tool_call_id, message_type FROM messages WHERE agent_id = ? AND idx = ?",
        params: [id, idx],
    })) as Array<{ idx: number | string; role: string; tool_call_id: string | null; message_type: string | null }>;
    const target = targetRows[0];
    if (!target) throw notFound("message not found");
    if (target.role !== "user" || target.tool_call_id != null || target.message_type === "agent_message") {
        throw bad("only user messages can be edited");
    }

    const metaRow = ((await ctx.fns.procs.db.select({
        sql: "SELECT project_id, icon, created_at FROM agents WHERE id = ?",
        params: [id],
    })) as Array<{ project_id?: string | null; icon?: string | null; created_at?: number | string | null }>)[0];

    const inheritsAncestor = Boolean(source.parentId && source.forkOffset !== 0);
    const child = await ctx.fns.agent.start({
        model: source.model,
        title: source.title ?? "",
        workspaceDir: source.workspaceDir,
        workspaceHost: source.workspaceHost,
        systemPrompt: source.systemPrompt,
        systemPromptName: source.systemPromptName,
        systemPromptCore: source.systemPromptCore,
        tools: source.tools ? [...source.tools] : undefined,
        meta: source.meta ? JSON.parse(JSON.stringify(source.meta)) : null,
        visibility: source.visibility ?? "nav",
        parentId: inheritsAncestor ? source.parentId : null,
        forkOffset: inheritsAncestor ? source.forkOffset : null,
        projectId: metaRow?.project_id ? String(metaRow.project_id) : undefined,
    });

    child.reasoningEffort = source.reasoningEffort ?? "auto";
    child.statusLine = source.statusLine ?? "";
    child.statusLineMode = source.statusLineMode ?? "global";
    child.statusLineEvery = source.statusLineEvery ?? 1;
    child.functionRagEnabled = source.functionRagEnabled === true;
    child.functionRagGateEnabled = source.functionRagGateEnabled === true;
    child.jevRerankEnabled = source.jevRerankEnabled === true;
    child.createdBy = source.createdBy ?? child.createdBy;
    child.icon = source.icon ?? metaRow?.icon ?? null;

    const { results: _legacyResults, resultSeq: _legacyResultSeq, ...durableScratchpad } = source.scratchpad ?? {};
    child.scratchpad = JSON.parse(JSON.stringify(durableScratchpad));

    await ctx.fns.session.save({ agent: child });
    if (child.icon != null) {
        await ctx.fns.procs.db.run({
            sql: "UPDATE agents SET icon = ? WHERE id = ?",
            params: [child.icon, child.id],
        });
    }

    // Clone all persisted messages strictly before `idx`, preserving exact `idx` alignment.
    const prefixMessages = (await ctx.fns.procs.db.select({
        sql: `
            SELECT idx, role, content, tool_calls, tool_call_id, message_type, ts,
                   excluded_from_llm, excluded_from_cursor, author, result_ref, usage
            FROM messages
            WHERE agent_id = ? AND idx < ?
            ORDER BY idx ASC
        `,
        params: [id, idx],
    })) as any[];
    for (const m of prefixMessages) {
        const resultRef = m.result_ref == null ? null : (typeof m.result_ref === "string" ? m.result_ref : JSON.stringify(m.result_ref));
        const usage = m.usage == null ? null : (typeof m.usage === "string" ? m.usage : JSON.stringify(m.usage));
        const toolCalls = m.tool_calls == null ? null : (typeof m.tool_calls === "string" ? m.tool_calls : JSON.stringify(m.tool_calls));
        await ctx.fns.procs.db.run({
            sql: `
                INSERT INTO messages (agent_id, idx, role, content, tool_calls, tool_call_id, message_type, ts, excluded_from_llm, excluded_from_cursor, author, result_ref, usage)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?::jsonb)
            `,
            params: [
                child.id,
                Number(m.idx),
                m.role,
                m.content ?? null,
                toolCalls,
                m.tool_call_id ?? null,
                m.message_type ?? "message",
                Number(m.ts ?? Date.now()),
                Number(m.excluded_from_llm ?? 0),
                Number(m.excluded_from_cursor ?? 0),
                m.author ?? null,
                resultRef,
                usage,
            ],
        });
    }

    // Clone all persisted UI events strictly before the first event belonging to messageIdx >= idx.
    const sourceEvents = (await ctx.fns.procs.db.select({
        sql: "SELECT idx, type, payload, ts, actor FROM events WHERE agent_id = ? ORDER BY idx ASC",
        params: [id],
    })) as Array<{ idx: number | string; type: string; payload: string; ts: number | string; actor: string | null }>;
    let boundaryEventIdx: number | null = null;
    for (const ev of sourceEvents) {
        let mi: unknown;
        try { mi = JSON.parse(ev.payload)?.messageIdx; } catch { /* malformed payload has no messageIdx */ mi = undefined; }
        if (mi != null && Number(mi) >= idx) {
            boundaryEventIdx = Number(ev.idx);
            break;
        }
    }
    const prefixEvents = boundaryEventIdx == null
        ? sourceEvents
        : sourceEvents.filter(ev => Number(ev.idx) < boundaryEventIdx!);
    for (const ev of prefixEvents) {
        await ctx.fns.procs.db.run({
            sql: "INSERT INTO events (agent_id, idx, type, payload, ts, actor) VALUES (?, ?, ?, ?, ?, ?)",
            params: [child.id, Number(ev.idx), ev.type, ev.payload, Number(ev.ts ?? Date.now()), ev.actor ?? null],
        });
    }

    await ctx.fns.session.syncAgentState({ agent: child });

    // Submit the replacement user turn through the standard submission pipeline.
    const submitted = await ctx.fns.agent.submitMessage({
        agentId: child.id,
        text: trimmed,
        ...(opts.requestId ? { requestId: opts.requestId } : {}),
        ...(opts.debounceMs != null ? { debounceMs: opts.debounceMs } : {}),
    });

    // Persist branch group membership: reuse existing group when editing from an existing branch.
    const now = Date.now();
    const existingGroup = ((await ctx.fns.procs.db.select({
        sql: "SELECT group_id FROM message_branches WHERE agent_id = ? AND message_idx = ?",
        params: [id, idx],
    })) as Array<{ group_id: string }>)[0];

    let groupId: string;
    if (existingGroup) {
        groupId = String(existingGroup.group_id);
        const maxRow = ((await ctx.fns.procs.db.select({
            sql: "SELECT COALESCE(MAX(ordinal), 0) AS max_ord FROM message_branches WHERE group_id = ?",
            params: [groupId],
        })) as Array<{ max_ord: number | string }>)[0];
        const nextOrd = Number(maxRow?.max_ord ?? 0) + 1;
        await ctx.fns.procs.db.run({
            sql: "INSERT INTO message_branches (group_id, agent_id, message_idx, ordinal, created_at) VALUES (?, ?, ?, ?, ?)",
            params: [groupId, child.id, submitted.messageIdx, nextOrd, now],
        });
    } else {
        groupId = crypto.randomUUID();
        const sourceTs = Number(metaRow?.created_at ?? now);
        await ctx.fns.procs.db.run({
            sql: "INSERT INTO message_branches (group_id, agent_id, message_idx, ordinal, created_at) VALUES (?, ?, ?, ?, ?)",
            params: [groupId, id, idx, 1, sourceTs],
        });
        await ctx.fns.procs.db.run({
            sql: "INSERT INTO message_branches (group_id, agent_id, message_idx, ordinal, created_at) VALUES (?, ?, ?, ?, ?)",
            params: [groupId, child.id, submitted.messageIdx, 2, now],
        });
    }

    await ctx.fns.events.emitAgentsChanged({ agentId: child.id, reason: "fork" });
    ctx.fns.procs.events.refresh({ topic: `agent:${id}`, reason: "branch" });

    return {
        agent: child,
        messageIdx: submitted.messageIdx,
        groupId,
        url: `/agent/${encodeURIComponent(child.id)}`,
    };
}
