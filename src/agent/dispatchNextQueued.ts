/**
 * Pop the single oldest queued message for an idle agent and schedule it as one dedicated turn.
 *
 * Called by workerLoop after a clean turn finishes (and was not manually stopped). A single
 * atomic `DELETE ... RETURNING` checks that the agent is still idle with no scheduled run and
 * locks only the popped queue row (`FOR UPDATE OF q SKIP LOCKED`), avoiding nested or competing
 * pool transactions while guaranteeing two concurrent calls can never pop two items at once.
 * @param opts.agentId Agent whose queue head may be dispatched.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose queue head may be dispatched. */
        agentId: string;
    },
): Promise<{ dispatched: boolean; itemId?: string; messageIdx?: number }> {
    const agentId = String(opts.agentId ?? "");
    if (!agentId) return { dispatched: false };

    const res = await ctx.fns.procs.db.run({
        sql: `DELETE FROM agent_message_queue
              WHERE id = (
                  SELECT q.id
                  FROM agent_message_queue q
                  JOIN agents a ON a.id = q.agent_id
                  WHERE q.agent_id = ?
                    AND a.run_state = 'idle'
                    AND a.next_run_at IS NULL
                    AND a.archived_at IS NULL
                  ORDER BY q.position ASC, q.created_at ASC, q.id ASC
                  LIMIT 1
                  FOR UPDATE OF q SKIP LOCKED
              )
              RETURNING id, agent_id, text, context, caption, caption_title, request_id, attachments, position, created_at`,
        params: [agentId],
    });
    const popped = (res.rows as any[])?.[0];
    if (!popped) return { dispatched: false };

    const attachments = parseAttachments(popped.attachments);
    const out = await ctx.fns.agent.submitMessage({
        agentId,
        text: String(popped.text ?? ""),
        context: popped.context == null ? undefined : String(popped.context),
        caption: popped.caption == null ? undefined : String(popped.caption),
        captionTitle: popped.caption_title == null ? undefined : String(popped.caption_title),
        requestId: popped.request_id == null ? undefined : String(popped.request_id),
        committedAttachments: attachments,
        mode: "immediate",
        debounceMs: 0,
    });

    // Best-effort live refresh; the dispatched message and queue update are already persisted.
    try { ctx.fns.procs.events?.refresh?.({ topic: `agent:${agentId}`, reason: "queue-dispatched" }); } catch {}

    return { dispatched: !out.duplicate, itemId: String(popped.id), messageIdx: out.messageIdx };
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
