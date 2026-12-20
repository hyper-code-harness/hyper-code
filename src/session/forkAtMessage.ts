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
    const bad = (reason: string, message: string) => Object.assign(new Error(message), { code: "bad_input", reason });
    const notFound = (reason: string, message: string) => Object.assign(new Error(message), { code: "not_found", reason });

    if (!Number.isInteger(idx) || idx < 0) throw bad("invalid_index", "invalid message index");
    const trimmed = String(opts.text ?? "").trim();
    if (!trimmed) throw bad("empty_input", "empty input");
    if (/^\/selfcompact(?:\s+(on|off|default))?\s*$/i.test(trimmed)) {
        throw bad("unsupported_command", "slash commands cannot be used when editing a message");
    }

    const source = (ctx.state as any).agent?.[id] ?? await ctx.fns.session.load({ id });
    if (!source) throw notFound("agent_not_found", "agent not found");

    const targetRows = (await ctx.fns.procs.db.select({
        sql: "SELECT idx, role, tool_call_id, message_type FROM messages WHERE agent_id = ? AND idx = ?",
        params: [id, idx],
    })) as Array<{ idx: number | string; role: string; tool_call_id: string | null; message_type: string | null }>;
    const target = targetRows[0];
    if (!target) throw notFound("message_not_found", "message not found");
    if (target.role !== "user" || target.tool_call_id != null || target.message_type === "agent_message") {
        throw bad("not_user_message", "only user messages can be edited");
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

    // Clear stale sentAt on cloned plan task attachments that were delivered at or after `idx`
    // (or otherwise excluded from the inherited prefix), matching session.fork.
    const planTasks: any[] = Array.isArray(child.scratchpad.plan?.tasks) ? child.scratchpad.plan.tasks : [];
    if (planTasks.some(task => (Array.isArray(task?.attachments) ? task.attachments : []).some((file: any) => file?.sentAt))) {
        const inheritedMessages = await ctx.fns.session.getFullMessages({ id: child.id });
        const inherited = new Set<string>();
        for (const message of inheritedMessages)
            for (const part of Array.isArray((message as any)?.content) ? (message as any).content : [])
                if (part?.attachmentId) inherited.add(String(part.attachmentId));
        for (const task of planTasks)
            for (const file of Array.isArray(task?.attachments) ? task.attachments : [])
                if (file?.sentAt && !inherited.has(String(file.attachmentId))) delete file.sentAt;
    }

    await ctx.fns.session.save({ agent: child });
    if (child.icon != null) {
        await ctx.fns.procs.db.run({
            sql: "UPDATE agents SET icon = ? WHERE id = ?",
            params: [child.icon, child.id],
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
    if (!Number.isInteger(submitted.messageIdx) || submitted.messageIdx < 0) {
        await ctx.fns.session.archive({ id: child.id }).catch(() => { /* best-effort cleanup */ });
        throw bad("unsupported_command", "slash commands cannot be used when editing a message");
    }

    // Persist branch group membership and ancestor prefix switchers atomically under
    // canonical lock order (source slot -> group) so concurrent forks never collide or duplicate ordinals.
    const now = Date.now();
    const sourceTs = Number(metaRow?.created_at ?? now);
    const groupId = String(await ctx.fns.procs.db.transaction({
        fn: async (): Promise<string> => {
            await ctx.fns.procs.db.select({
                sql: "SELECT pg_advisory_xact_lock(hashtext('message_branches:source'), hashtext(?::text))",
                params: [`${id}:${idx}`],
            });
            let existingGroup = ((await ctx.fns.procs.db.select({
                sql: "SELECT group_id FROM message_branches WHERE agent_id = ? AND message_idx = ?",
                params: [id, idx],
            })) as Array<{ group_id: string }>)[0];

            if (!existingGroup) {
                const candidateGroupId = crypto.randomUUID();
                await ctx.fns.procs.db.run({
                    sql: `
                        INSERT INTO message_branches (group_id, agent_id, message_idx, ordinal, created_at)
                        VALUES (?, ?, ?, 1, ?)
                        ON CONFLICT (agent_id, message_idx) DO NOTHING
                    `,
                    params: [candidateGroupId, id, idx, sourceTs],
                });
                existingGroup = ((await ctx.fns.procs.db.select({
                    sql: "SELECT group_id FROM message_branches WHERE agent_id = ? AND message_idx = ?",
                    params: [id, idx],
                })) as Array<{ group_id: string }>)[0];
            }

            const gid = String(existingGroup!.group_id);
            await ctx.fns.procs.db.select({
                sql: "SELECT pg_advisory_xact_lock(hashtext('message_branches:group'), hashtext(?::text))",
                params: [gid],
            });

            const maxRow = ((await ctx.fns.procs.db.select({
                sql: "SELECT COALESCE(MAX(ordinal), 0) AS max_ord FROM message_branches WHERE group_id = ?",
                params: [gid],
            })) as Array<{ max_ord: number | string }>)[0];
            const nextOrd = Number(maxRow?.max_ord ?? 0) + 1;

            await ctx.fns.procs.db.run({
                sql: `
                    INSERT INTO message_branches (group_id, agent_id, message_idx, ordinal, created_at)
                    VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT (agent_id, message_idx) DO NOTHING
                `,
                params: [gid, child.id, submitted.messageIdx, nextOrd, now],
            });

            // Copy ancestor branch switchers for prefix messages (< idx), preserving group and ordinal.
            await ctx.fns.procs.db.run({
                sql: `
                    INSERT INTO message_branches (group_id, agent_id, message_idx, ordinal, created_at)
                    SELECT group_id, ?, message_idx, ordinal, GREATEST(?::bigint, created_at + 1)
                    FROM message_branches
                    WHERE agent_id = ? AND message_idx < ?
                    ON CONFLICT (agent_id, message_idx) DO NOTHING
                `,
                params: [child.id, now, id, idx],
            });

            return gid;
        },
    }));

    await ctx.fns.events.emitAgentsChanged({ agentId: child.id, reason: "fork" });
    ctx.fns.procs.events.refresh({ topic: `agent:${id}`, reason: "branch" });

    return {
        agent: child,
        messageIdx: submitted.messageIdx,
        groupId,
        url: `/agent/${encodeURIComponent(child.id)}`,
    };
}
