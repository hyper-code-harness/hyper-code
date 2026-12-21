/**
 * List pending queued follow-up messages for one agent in FIFO order.
 *
 * Reads directly from Postgres so queued items survive reloads and stay consistent across tabs.
 * @param opts.agentId Agent whose pending message queue is read.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose pending message queue is read. */
        agentId: string;
    },
): Promise<types.agent.QueuedMessage[]> {
    const agentId = String(opts.agentId ?? "");
    if (!agentId) return [];
    const rows = (await ctx.fns.procs.db.select({
        sql: `SELECT id, agent_id, text, context, caption, caption_title, request_id, attachments, position, created_at
              FROM agent_message_queue
              WHERE agent_id = ?
              ORDER BY position ASC, created_at ASC, id ASC`,
        params: [agentId],
    })) as any[];
    return rows.map((row) => ({
        id: String(row.id),
        agentId: String(row.agent_id),
        text: String(row.text ?? ""),
        context: row.context == null ? null : String(row.context),
        caption: row.caption == null ? null : String(row.caption),
        captionTitle: row.caption_title == null ? null : String(row.caption_title),
        requestId: row.request_id == null ? null : String(row.request_id),
        attachments: parseAttachments(row.attachments),
        position: Number(row.position ?? 0),
        createdAt: Number(row.created_at ?? 0),
    }));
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
