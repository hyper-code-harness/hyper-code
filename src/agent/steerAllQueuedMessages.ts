/**
 * Combine all pending queued follow-up messages for an agent in FIFO order and steer immediately.
 *
 * Atomically locks the agent row and pops every queued row for `agentId` so concurrent dispatches
 * cannot race with the promotion, then submits the combined text and all committed attachments via
 * `agent.submitMessage` in `steer` mode (`debounceMs: 0`). If `submitMessage` throws, every popped
 * row is restored to `agent_message_queue` with its original position and metadata.
 * @param opts.agentId Agent whose pending follow-up queue is steered as one turn.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose pending follow-up queue is steered as one turn. */
        agentId: string;
    },
): Promise<{ steered: boolean; count: number; messageIdx?: number; duplicate?: boolean; sendAt?: number | null }> {
    const agentId = String(opts.agentId ?? "");
    if (!agentId) return { steered: false, count: 0 };

    const popped = await ctx.fns.procs.db.run({
        sql: `WITH locked_agent AS (
                  SELECT id, run_state, next_run_at, last_error,
                         EXISTS (SELECT 1 FROM messages m
                                 WHERE m.agent_id = agents.id AND m.role = 'user' AND m.excluded_from_cursor = 0
                                   AND m.idx > COALESCE(agents.last_processed_msg_idx, -1)) AS has_pending_user
                  FROM agents
                  WHERE id = ?
                  FOR UPDATE
              ),
              deleted AS (
                  DELETE FROM agent_message_queue
                  WHERE agent_id = (SELECT id FROM locked_agent)
                  RETURNING id, agent_id, text, context, caption, caption_title, request_id, attachments, position, created_at
              )
              SELECT d.id, d.agent_id, d.text, d.context, d.caption, d.caption_title, d.request_id, d.attachments, d.position, d.created_at,
                     a.run_state, a.next_run_at, a.last_error, a.has_pending_user
              FROM deleted d
              JOIN locked_agent a ON a.id = d.agent_id
              ORDER BY d.position ASC, d.created_at ASC, d.id ASC`,
        params: [agentId],
    });
    const rows = (popped.rows as any[]) ?? [];
    if (!rows.length) return { steered: false, count: 0 };

    const combinedText = rows
        .map((row) => String(row.text ?? "").trim())
        .filter(Boolean)
        .join("\n\n");
    const combinedContext = rows
        .map((row) => (row.context == null ? "" : String(row.context).trim()))
        .filter(Boolean)
        .join("\n\n") || undefined;
    const combinedAttachments: types.agent.QueuedMessageAttachment[] = [];
    for (const row of rows) {
        combinedAttachments.push(...parseAttachments(row.attachments));
    }

    const first = rows[0];
    const liveAgent: any = await Promise.resolve()
        .then(() => ctx.fns.agent.getLive?.({ id: agentId }))
        .catch(() => null);
    const running = first?.run_state === "running" || liveAgent?.isStreaming === true;
    const hasScheduledPending = first?.next_run_at != null && !first?.last_error && Boolean(first?.has_pending_user);
    const isBusy = running || hasScheduledPending;

    const caption = isBusy
        ? `steered (${rows.length} queued)`
        : (rows.length === 1 && first?.caption != null ? String(first.caption) : undefined);
    const captionTitle = isBusy
        ? `Steered active turn (${rows.length} queued ${rows.length === 1 ? "message" : "messages"})`
        : (rows.length === 1 && first?.caption_title != null ? String(first.caption_title) : undefined);

    let out: Awaited<ReturnType<typeof ctx.fns.agent.submitMessage>>;
    try {
        out = await ctx.fns.agent.submitMessage({
            agentId,
            text: combinedText,
            context: combinedContext,
            caption,
            captionTitle,
            requestId: rows.length === 1 && first?.request_id != null ? String(first.request_id) : undefined,
            committedAttachments: combinedAttachments,
            mode: "steer",
            debounceMs: 0,
        });
    } catch (error) {
        for (const row of rows) {
            const rowAttachments = parseAttachments(row.attachments);
            await ctx.fns.procs.db.run({
                sql: `INSERT INTO agent_message_queue
                      (id, agent_id, text, context, caption, caption_title, request_id, attachments, position, created_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?)
                      ON CONFLICT (id) DO NOTHING`,
                params: [
                    String(row.id),
                    agentId,
                    String(row.text ?? ""),
                    row.context ?? null,
                    row.caption ?? null,
                    row.caption_title ?? null,
                    row.request_id ?? null,
                    typeof row.attachments === "string" ? row.attachments : JSON.stringify(rowAttachments),
                    Number(row.position ?? 0),
                    Number(row.created_at ?? Date.now()),
                ],
            }).catch(() => undefined);
        }
        throw error;
    }

    // Best-effort live refresh; the steered turn is already persisted.
    try { ctx.fns.procs.events?.refresh?.({ topic: `agent:${agentId}`, reason: "queue-steered" }); } catch {}

    return {
        steered: !out.duplicate,
        count: rows.length,
        messageIdx: out.messageIdx,
        duplicate: out.duplicate,
        sendAt: out.sendAt,
    };
}

function parseAttachments(raw: unknown): types.agent.QueuedMessageAttachment[] {
    if (Array.isArray(raw)) return raw as types.agent.QueuedMessageAttachment[];
    if (typeof raw !== "string" || !raw.trim()) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        // Malformed legacy payload falls back to an empty attachment list.
        return [];
    }
}
