/**
 * Draws the status of a chat run: the quiet badge in its live region, or the composer's stop control.
 *
 * Reads the chat's run state, its parking and, while it runs, the time of its latest event and the number of tool
 * calls of the run; the markup itself is drawn by agent.statusBarDraw. Served by GET /agent/:id/statusbar.
 * @param opts.agentId Target agent identifier.
 * @param opts.initialUsage Initial token usage shown in the status bar.
 * @param opts.part Which piece to draw: the status region or the composer's stop control. @default "status"
 */
export default async function (ctx: Context, _session: Session | null, opts: {
        /** Agent id used by the operation. */
agentId: string;
        /** Initial usage used by the operation. */
initialUsage?: any;
        /** Render only the composer stop control or the informational top-bar status. */
        part?: 'status' | 'stop' }): Promise<string> {
    const { agentId, initialUsage } = opts;
    const part = opts.part ?? 'status';
    let usage = initialUsage;
    const now = Date.now();
    const row = ((await ctx.fns.procs.db.select({
        sql: 'SELECT run_state, run_started_at, next_run_at, last_processed_msg_idx, last_error, scratchpad FROM agents WHERE id = ?',
        params: [agentId],
    })) as any[])[0];
    let parked: any = null;
    try { parked = JSON.parse(String(row?.scratchpad ?? '{}'))?.parked ?? null; } catch { parked = null; }

    if (!usage) {
        const lastEvent = ((await ctx.fns.procs.db.select({
            sql: 'SELECT payload FROM events WHERE agent_id = ? AND type = \'assistant\' ORDER BY idx DESC LIMIT 1',
            params: [agentId],
        })) as any[])[0];
        usage = lastEvent ? JSON.parse(lastEvent.payload).usage : null;
    }
    let lastEventAt: number | null = null;
    let toolCalls = 0;
    if (row?.run_state === 'running') {
        const lastEv = ((await ctx.fns.procs.db.select({
            sql: 'SELECT MAX(ts) AS t FROM events WHERE agent_id = ?',
            params: [agentId],
        })) as any[])[0];
        lastEventAt = lastEv?.t ? Number(lastEv.t) : null;
        toolCalls = Number(((await ctx.fns.procs.db.select({
            sql: `SELECT count(*)::int AS n FROM events WHERE agent_id = ? AND type = 'tool_call' AND ts >= ?`,
            params: [agentId, Number(row.run_started_at ?? now)],
        })) as any[])[0]?.n ?? 0);
    }
    return ctx.fns.agent.statusBarDraw({
        agentId,
        now,
        part,
        runState: row?.run_state ?? null,
        runStartedAt: row?.run_started_at == null ? null : Number(row.run_started_at),
        nextRunAt: row?.next_run_at ? Number(row.next_run_at) : null,
        lastEventAt,
        toolCalls,
        parked: parked || null,
        lastError: row?.last_error ? String(row.last_error) : null,
    });
}
