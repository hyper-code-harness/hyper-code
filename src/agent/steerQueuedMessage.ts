/**
 * Promote one queued follow-up message out of the queue and steer the agent immediately.
 *
 * Atomically removes the queued row so it cannot also be dispatched later by workerLoop, then
 * hands its text and committed attachments to agent.submitMessage in `steer` mode (`debounceMs: 0`).
 * @param opts.agentId Agent that owns the queued item.
 * @param opts.itemId Queued item identifier to promote.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent that owns the queued item. */
        agentId: string;
        /** Queued item identifier to promote. */
        itemId: string;
    },
): Promise<{ found: boolean; steered: boolean; messageIdx?: number; duplicate?: boolean; sendAt?: number | null }> {
    const agentId = String(opts.agentId ?? "");
    const itemId = String(opts.itemId ?? "");
    if (!agentId || !itemId) return { found: false, steered: false };

    const deleted = await ctx.fns.procs.db.run({
        sql: `DELETE FROM agent_message_queue
              WHERE id = ? AND agent_id = ?
              RETURNING id, agent_id, text, context, caption, caption_title, request_id, attachments, position, created_at`,
        params: [itemId, agentId],
    });
    const row = (deleted.rows as any[])?.[0];
    if (!row) return { found: false, steered: false };

    const attachments = parseAttachments(row.attachments);
    const out = await ctx.fns.agent.submitMessage({
        agentId,
        text: String(row.text ?? ""),
        context: row.context == null ? undefined : String(row.context),
        caption: row.caption == null ? undefined : String(row.caption),
        captionTitle: row.caption_title == null ? undefined : String(row.caption_title),
        requestId: row.request_id == null ? undefined : String(row.request_id),
        committedAttachments: attachments,
        mode: "steer",
        debounceMs: 0,
    });

    // Best-effort live refresh; the steered turn is already persisted.
    try { ctx.fns.procs.events?.refresh?.({ topic: `agent:${agentId}`, reason: "queue-steered" }); } catch {}

    return {
        found: true,
        steered: !out.duplicate,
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
