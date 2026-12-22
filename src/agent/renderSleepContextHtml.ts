/** Render sleep context html for the runtime.  * @param opts.sleepContext Persisted sleep context.
 * @param opts.events Agent events to render.
 * @param opts.agentId Target agent identifier.
*/
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Sleep context used by the operation. */
    sleepContext: Record<string, any>;
        /** Events to persist or render. */
    events: any[];
        /** Agent id used by the operation. */
    agentId: string },
): Promise<string> {
    const sleep = ctx.fns.agent.normalizeSleepContext({ sleepContext: opts.sleepContext });
    if (sleep?.mode !== "compact") return "";
    const generation = ctx.fns.agent.getSleepGeneration({ sleepContext: sleep, kind: "active" });
    if (!generation) return "";
    const contextMessages = generation.contextAgentId
        ? await ctx.fns.session.getMessages({ id: String(generation.contextAgentId) })
        : generation.contextMessages;
    if (!Array.isArray(contextMessages) || contextMessages.length === 0) return "";

    const syntheticEvents = contextMessages.map((message: any) => ({
        type: message.role === "assistant" ? "assistant" : "user",
        text: typeof message.content === "string" ? message.content : JSON.stringify(message.content ?? ""),
        compactContext: true,
    }));
    const syntheticHtml = (await Promise.all(syntheticEvents.map((event: any) =>
        // No agentId: synthetic context is read-only and must not get transcript delete controls.
        ctx.fns.agent.renderEventHtml({ event }),
    ))).join("\n");

    // tailStart counts the agent's context history (inherited prefix + own rows,
    // excluded rows skipped), events carry the persisted own-row idx: map the
    // position to the idx of the row it points at.
    const h = await ctx.fns.agent.contextHistory({ id: opts.agentId });
    const { start } = ctx.fns.agent.compactTail({ generation, agentId: opts.agentId, inherited: h.inherited, length: h.messages.length });
    const tailStart = start ?? 0;
    const tailIdx = tailStart < h.inherited ? 0
        : tailStart >= h.messages.length ? Number(h.messages.at(-1)?.idx ?? -1) + 1
        : Number(h.messages[tailStart]?.idx ?? 0);
    // Events that belong to no message (a /btw answer, plan cards, notices) stay visible once the tail has
    // begun: they are shown to the person and never reach the model, so the compaction cut does not apply.
    // The boundary is the last event of the whole chat that belongs to a message before the tail — not the
    // first one in the loaded window, which may hold only such cards. Events after it stay visible.
    const messageIdxOf = (event: any) => event?.messageIdx == null ? null : Number(event.messageIdx);
    let boundary = -1;
    const db = (ctx.fns as any).procs?.db;
    if (db?.select) {
        const rows = await db.select({
            sql: `SELECT MAX(idx) AS b FROM events WHERE agent_id = ? AND payload::jsonb->>'messageIdx' ~ '^[0-9]+$'
                  AND (payload::jsonb->>'messageIdx')::bigint < ?`,
            params: [opts.agentId, tailIdx],
        }).catch(() => null) as any[] | null;
        boundary = rows?.[0]?.b == null ? -1 : Number(rows[0].b);
    } else {
        for (const event of opts.events) { const m = messageIdxOf(event); if (m != null && Number.isInteger(m) && m < tailIdx) boundary = Math.max(boundary, Number(event.idx ?? -1)); }
    }
    const tailEvents = opts.events.filter((event: any) => {
        if (Number(event?.idx ?? -1) <= boundary) return false;
        const m = messageIdxOf(event);
        return m == null || !Number.isInteger(m) || m >= tailIdx;
    });
    const tailHtml = await ctx.fns.agent.renderEventsHtml({ events: tailEvents, agentId: opts.agentId });
    const sourceOffset = h.messages.length;
    const hidden = Math.max(0, tailStart);

    const w = ctx.fns.w;
    const head = w.eventNote({
        text: "Compact context active",
        icon: "moon-stars",
        body: w.escape({ text: `The model sees the consolidation and recent messages. Full history is preserved; ${hidden} of ${sourceOffset} original messages are hidden.` }),
    });
    return `${head}\n${syntheticHtml}${tailHtml ? `\n${w.divider({ label: "recent messages" })}\n${tailHtml}` : ""}`;
}
