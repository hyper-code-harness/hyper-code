/**
 * Pop the single oldest queued message for an idle agent and schedule it as one dedicated turn.
 *
 * Called by workerLoop after a clean turn finishes (and was not manually stopped). A single
 * atomic CTE locks the agent row (`FOR UPDATE SKIP LOCKED`), reserves `next_run_at`, and pops
 * strictly one oldest queue row so concurrent calls can never pop two items at once. If handing
 * the popped row to `agent.submitMessage` fails, the row is restored and the reservation cleared.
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

    const reservedAt = Date.now();
    const res = await ctx.fns.procs.db.run({
        sql: `WITH locked_agent AS (
                  SELECT id
                  FROM agents
                  WHERE id = ?
                    AND run_state = 'idle'
                    AND next_run_at IS NULL
                    AND archived_at IS NULL
                  FOR UPDATE SKIP LOCKED
              ),
              candidate AS (
                  SELECT q.id
                  FROM agent_message_queue q
                  JOIN locked_agent a ON a.id = q.agent_id
                  ORDER BY q.position ASC, q.created_at ASC, q.id ASC
                  LIMIT 1
                  FOR UPDATE OF q SKIP LOCKED
              ),
              reserve AS (
                  UPDATE agents
                  SET next_run_at = ?, updated_at = ?
                  WHERE id = (SELECT id FROM locked_agent)
                    AND EXISTS (SELECT 1 FROM candidate)
                  RETURNING id
              )
              DELETE FROM agent_message_queue
              WHERE id = (SELECT id FROM candidate)
                AND EXISTS (SELECT 1 FROM reserve)
              RETURNING id, agent_id, text, context, caption, caption_title, request_id, attachments, position, created_at`,
        params: [agentId, reservedAt, reservedAt],
    });
    const popped = (res.rows as any[])?.[0];
    if (!popped) return { dispatched: false };

    const attachments = parseAttachments(popped.attachments);
    let out: Awaited<ReturnType<typeof ctx.fns.agent.submitMessage>>;
    try {
        out = await ctx.fns.agent.submitMessage({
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
    } catch (error) {
        await ctx.fns.procs.db.run({
            sql: `INSERT INTO agent_message_queue
                  (id, agent_id, text, context, caption, caption_title, request_id, attachments, position, created_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                  ON CONFLICT (id) DO NOTHING`,
            params: [
                String(popped.id),
                agentId,
                String(popped.text ?? ""),
                popped.context ?? null,
                popped.caption ?? null,
                popped.caption_title ?? null,
                popped.request_id ?? null,
                typeof popped.attachments === "string" ? popped.attachments : JSON.stringify(attachments),
                Number(popped.position ?? 0),
                Number(popped.created_at ?? reservedAt),
            ],
        }).catch(() => undefined);
        await ctx.fns.procs.db.run({
            sql: "UPDATE agents SET next_run_at = NULL WHERE id = ? AND next_run_at = ? AND run_state = 'idle'",
            params: [agentId, reservedAt],
        }).catch(() => undefined);
        throw error;
    }

    if (out.duplicate) {
        await ctx.fns.procs.db.run({
            sql: "UPDATE agents SET next_run_at = NULL WHERE id = ? AND next_run_at = ? AND run_state = 'idle'",
            params: [agentId, reservedAt],
        }).catch(() => undefined);
    }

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
