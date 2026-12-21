/**
 * Append one pending follow-up message to an agent's durable FIFO queue.
 *
 * Enforces idempotency on `requestId` against both the transcript and the queue, allocates the next
 * monotonic position, and emits a live refresh on `agent:<id>` so open tabs update the queue tray.
 * @param opts.agentId Agent that owns the queued message.
 * @param opts.text User message text.
 * @param opts.context Optional model-only context appended when dispatched.
 * @param opts.caption Optional quiet caption shown under the bubble when dispatched.
 * @param opts.captionTitle Optional tooltip for the caption.
 * @param opts.requestId Optional idempotency key; duplicate submissions are ignored.
 * @param opts.attachments Already-persisted attachment refs and metadata.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent that owns the queued message. */
        agentId: string;
        /** User message text. */
        text: string;
        /** Optional model-only context appended when dispatched. */
        context?: string;
        /** Optional quiet caption shown under the bubble when dispatched. */
        caption?: string;
        /** Optional tooltip for the caption. */
        captionTitle?: string;
        /** Optional idempotency key; duplicate submissions are ignored. */
        requestId?: string;
        /** Already-persisted attachment refs and metadata. */
        attachments?: types.agent.QueuedMessageAttachment[];
    },
): Promise<{ item: types.agent.QueuedMessage | null; duplicate: boolean }> {
    const agentId = String(opts.agentId ?? "");
    const text = String(opts.text ?? "").trim();
    const attachments = Array.isArray(opts.attachments) ? opts.attachments : [];
    const requestId = String(opts.requestId ?? "").trim() || null;

    if (requestId) {
        const inTranscript = (await ctx.fns.procs.db.select({
            sql: "SELECT idx FROM messages WHERE agent_id = ? AND client_request_id = ? LIMIT 1",
            params: [agentId, requestId],
        })) as any[];
        if (inTranscript.length) return { item: null, duplicate: true };
        const inQueue = (await ctx.fns.procs.db.select({
            sql: "SELECT id FROM agent_message_queue WHERE agent_id = ? AND request_id = ? LIMIT 1",
            params: [agentId, requestId],
        })) as any[];
        if (inQueue.length) return { item: null, duplicate: true };
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    const context = opts.context ? String(opts.context).trim() || null : null;
    const caption = opts.caption ? String(opts.caption).trim().slice(0, 480) || null : null;
    const captionTitle = opts.captionTitle ? String(opts.captionTitle).trim().slice(0, 700) || null : null;

    const inserted = await ctx.fns.procs.db.run({
        sql: `INSERT INTO agent_message_queue (id, agent_id, text, context, caption, caption_title, request_id, attachments, position, created_at)
              SELECT ?, ?, ?, ?, ?, ?, ?, ?::jsonb, COALESCE(MAX(position), 0) + 1, ?
              FROM agent_message_queue
              WHERE agent_id = ?
              ON CONFLICT (agent_id, request_id) WHERE request_id IS NOT NULL AND request_id <> '' DO NOTHING
              RETURNING id, agent_id, text, context, caption, caption_title, request_id, attachments, position, created_at`,
        params: [id, agentId, text, context, caption, captionTitle, requestId, JSON.stringify(attachments), now, agentId],
    });
    const row = (inserted.rows as any[])?.[0];
    if (!row) return { item: null, duplicate: true };

    // Best-effort live refresh; the durable queue row is already committed.
    try { ctx.fns.procs.events?.refresh?.({ topic: `agent:${agentId}`, reason: "queue-enqueued" }); } catch {}

    return {
        duplicate: false,
        item: {
            id: String(row.id),
            agentId: String(row.agent_id),
            text: String(row.text ?? ""),
            context: row.context == null ? null : String(row.context),
            caption: row.caption == null ? null : String(row.caption),
            captionTitle: row.caption_title == null ? null : String(row.caption_title),
            requestId: row.request_id == null ? null : String(row.request_id),
            attachments: Array.isArray(row.attachments) ? row.attachments : attachments,
            position: Number(row.position ?? 0),
            createdAt: Number(row.created_at ?? now),
        },
    };
}
