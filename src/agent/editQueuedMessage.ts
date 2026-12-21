/**
 * Update the text of one pending queued follow-up message in place without changing its FIFO position.
 *
 * Refreshes open tabs on `agent:<id>` so the live queue tray reflects the edit immediately.
 * @param opts.agentId Agent that owns the queued item.
 * @param opts.itemId Queued item identifier to edit.
 * @param opts.text Updated user text.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent that owns the queued item. */
        agentId: string;
        /** Queued item identifier to edit. */
        itemId: string;
        /** Updated user text. */
        text: string;
    },
): Promise<{ updated: boolean; item: types.agent.QueuedMessage | null }> {
    const agentId = String(opts.agentId ?? "");
    const itemId = String(opts.itemId ?? "");
    const text = String(opts.text ?? "").trim();
    if (!agentId || !itemId) return { updated: false, item: null };

    const existing = ((await ctx.fns.procs.db.select({
        sql: "SELECT id, attachments FROM agent_message_queue WHERE id = ? AND agent_id = ?",
        params: [itemId, agentId],
    })) as any[])[0];
    if (!existing) return { updated: false, item: null };

    const attachments = parseAttachments(existing.attachments);
    if (!text && attachments.length === 0) {
        throw Object.assign(new Error("empty input"), { code: "bad_input" });
    }

    const updated = await ctx.fns.procs.db.run({
        sql: `UPDATE agent_message_queue
              SET text = ?
              WHERE id = ? AND agent_id = ?
              RETURNING id, agent_id, text, context, caption, caption_title, request_id, attachments, position, created_at`,
        params: [text, itemId, agentId],
    });
    const row = (updated.rows as any[])?.[0];
    if (!row) return { updated: false, item: null };

    // Best-effort live refresh; the edited queue row is already persisted.
    try { ctx.fns.procs.events?.refresh?.({ topic: `agent:${agentId}`, reason: "queue-edited" }); } catch {}

    return {
        updated: true,
        item: {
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
        },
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
