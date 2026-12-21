/**
 * Discard all pending queued follow-up messages for an agent.
 *
 * Used when an explicit stop requests `clearQueue: true`. Cleans unlinked attachment rows
 * belonging to cleared items and refreshes open tabs on `agent:<id>`.
 * @param opts.agentId Agent whose pending message queue is cleared.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose pending message queue is cleared. */
        agentId: string;
    },
): Promise<{ count: number }> {
    const agentId = String(opts.agentId ?? "");
    if (!agentId) return { count: 0 };

    const deleted = await ctx.fns.procs.db.run({
        sql: "DELETE FROM agent_message_queue WHERE agent_id = ? RETURNING attachments",
        params: [agentId],
    });
    const rows = (deleted.rows as any[]) ?? [];
    if (!rows.length) return { count: 0 };

    const attachmentIds: string[] = [];
    for (const row of rows) {
        const list = Array.isArray(row.attachments) ? row.attachments : parseJsonArray(row.attachments);
        for (const item of list) {
            if (typeof item?.meta?.id === "string" && item.meta.id) attachmentIds.push(item.meta.id);
        }
    }
    if (attachmentIds.length) {
        await ctx.fns.procs.db.run({
            sql: "DELETE FROM attachments WHERE agent_id = ? AND message_idx IS NULL AND id = ANY(?::text[])",
            params: [agentId, attachmentIds],
        }).catch(() => undefined);
    }

    // Best-effort live refresh; the queue rows are already cleared.
    try { ctx.fns.procs.events?.refresh?.({ topic: `agent:${agentId}`, reason: "queue-cleared" }); } catch {}

    return { count: rows.length };
}

function parseJsonArray(raw: unknown): any[] {
    if (typeof raw !== "string" || !raw.trim()) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        // Malformed legacy payload falls back to an empty array.
        return [];
    }
}
