/**
 * Remove one pending queued follow-up message before it is dispatched.
 *
 * Deletes the item atomically, cleans up any unlinked attachment rows owned solely by that queued
 * item, and refreshes open tabs on `agent:<id>`.
 * @param opts.agentId Agent that owns the queued message.
 * @param opts.itemId Identifier of the queued message to remove.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent that owns the queued message. */
        agentId: string;
        /** Identifier of the queued message to remove. */
        itemId: string;
    },
): Promise<{ removed: boolean; item: types.agent.QueuedMessage | null }> {
    const agentId = String(opts.agentId ?? "");
    const itemId = String(opts.itemId ?? "");
    if (!agentId || !itemId) return { removed: false, item: null };

    const deleted = await ctx.fns.procs.db.run({
        sql: `DELETE FROM agent_message_queue
              WHERE id = ? AND agent_id = ?
              RETURNING id, agent_id, text, context, caption, caption_title, request_id, attachments, position, created_at`,
        params: [itemId, agentId],
    });
    const row = (deleted.rows as any[])?.[0];
    if (!row) return { removed: false, item: null };

    const attachments = parseAttachments(row.attachments);
    const attachmentIds = attachments.map((a) => a?.meta?.id).filter((id): id is string => typeof id === "string" && id.length > 0);
    if (attachmentIds.length) {
        await ctx.fns.procs.db.run({
            sql: "DELETE FROM attachments WHERE agent_id = ? AND message_idx IS NULL AND id = ANY(?::text[])",
            params: [agentId, attachmentIds],
        }).catch(() => undefined);
    }

    // Best-effort live refresh; the queued item is already deleted.
    try { ctx.fns.procs.events?.refresh?.({ topic: `agent:${agentId}`, reason: "queue-removed" }); } catch {}

    return {
        removed: true,
        item: {
            id: String(row.id),
            agentId: String(row.agent_id),
            text: String(row.text ?? ""),
            context: row.context == null ? null : String(row.context),
            caption: row.caption == null ? null : String(row.caption),
            captionTitle: row.caption_title == null ? null : String(row.caption_title),
            requestId: row.request_id == null ? null : String(row.request_id),
            attachments,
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
