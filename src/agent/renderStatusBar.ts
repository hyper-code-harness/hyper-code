type Model = Parameters<Context["fns"]["agent"]["statusBarDraw"]>[0];
type Opts = {
    /** Chat whose run status is drawn. */
    agentId: string;
    /** Token usage of the last answer, when the caller already has it; not shown. */
    initialUsage?: any;
    /** Which piece to draw: the status region or the composer's stop control. @default "status" */
    part?: "status" | "stop";
    /** Current time in ms since epoch — every duration is counted to it. @default Date.now() */
    now?: number;
    /** Return the model instead of drawing it — a test reads the words, not the HTML (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/**
 * Draws the status of a chat run: the quiet badge in its live region, or the composer's stop control.
 *
 * The main function of the pair (docs/draw-functions.md): reads the chat's run state, its parking and, while it
 * runs, the time of its latest event and the tool calls of the run; says the one unusual thing — a run quiet for
 * over a minute, a queued start, a chat parked on a usage limit, the last error — and returns agent.statusBarDraw
 * of that model; with `onlyModel: true` it returns the model itself. A normal run says nothing here. Served by
 * GET /agent/:id/statusbar.
 * @param opts.agentId Chat whose run status is drawn.
 * @param opts.initialUsage Token usage of the last answer, when the caller already has it; not shown.
 * @param opts.part Which piece to draw: the status region or the composer's stop control. @default "status"
 * @param opts.now Current time in ms since epoch — every duration is counted to it. @default Date.now()
 * @param opts.onlyModel Return the model instead of drawing it. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<string>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<string | Model> {
    const model = await read();
    return opts.onlyModel ? model : ctx.fns.agent.statusBarDraw(model);

    async function read(): Promise<Model> {
        const { agentId, initialUsage } = opts;
        let usage = initialUsage;
        const now = opts.now ?? Date.now();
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
        const running = row?.run_state === 'running';
        const scheduled = !!row?.next_run_at;
        const activeBusy = running || (scheduled && !row?.last_error && !parked);
        const busy = running || scheduled;
        if (opts.part === 'stop') {
            const followUpMode = activeBusy ? await ctx.fns.agent.followUpMode?.({ agentId }) : "queue";
            return followUpMode === "steer"
                ? { agentId, part: 'stop', busy: activeBusy, followUpMode: 'steer' }
                : { agentId, part: 'stop', busy: activeBusy };
        }

        // One quiet badge says what is unusual; a normal run says nothing here (the arc around the stop button
        // and the clock after the tool row already say "running"). The tooltip carries the exact numbers.
        let badge: { text: string; tone: types.w.Tone; tip: string } | undefined;
        if (running) {
            const elapsedMs = now - Number(row.run_started_at ?? now);
            const lastEv = ((await ctx.fns.procs.db.select({
                sql: 'SELECT MAX(ts) AS t FROM events WHERE agent_id = ?',
                params: [agentId],
            })) as any[])[0];
            const quiet = lastEv?.t ? Math.round((now - Number(lastEv.t)) / 1000) : null;
            const tools = Number(((await ctx.fns.procs.db.select({
                sql: `SELECT count(*)::int AS n FROM events WHERE agent_id = ? AND type = 'tool_call' AND ts >= ?`,
                params: [agentId, Number(row.run_started_at ?? now)],
            })) as any[])[0]?.n ?? 0);
            // Over a minute without a single event is worth a look: the run may be stuck on a slow model or a tool.
            if (quiet != null && quiet > 60) badge = { text: `quiet ${shortDuration(quiet * 1000)}`, tone: 'warning', tip: `running ${shortDuration(elapsedMs)} · ${tools} tool call${tools === 1 ? '' : 's'}${quiet != null ? ` · last event ${quiet}s ago` : ''}` };
        } else if (row?.next_run_at) {
            const waits = Math.max(0, (Number(row.next_run_at) - now) / 1000).toFixed(1);
            badge = { text: `queued · ${waits}s`, tone: 'warning', tip: `queued · starts in ${waits}s` };
        } else if (parked) {
            const until = Number(parked.resetsAt ?? parked.wakeAt ?? 0);
            const left = until ? humanDelay(until - now) : null;
            badge = { text: `parked${left ? ` · ${left}` : ''}`, tone: 'warning', tip: `${parked.message ?? 'usage limit'} The agent will wake automatically.` };
        } else if (row?.last_error) {
            const err = String(row.last_error);
            badge = { text: `error: ${err.length > 40 ? err.slice(0, 40) + '…' : err}`, tone: 'danger', tip: `${err} — send a message to retry` };
        }
        // The SSE stream is the real trigger; the interval is only a watchdog. A running agent keeps a short one so
        // the elapsed counter stays honest; an idle one costs a request every half minute instead of one per second
        // — three widgets each polling once a second was what made a burst of clicks queue behind the browser's six
        // sockets.
        return { agentId, running, every: busy ? 5 : 30, ...(badge ? { badge } : {}) };
    }
}
// "8s", "37m", "2h 5m" — the running time at a glance.
function shortDuration(ms: number): string {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    if (seconds < 60) return `${seconds}s`;
    return humanDelay(ms);
}
// "3d 16h", "2h 14m", "8m" — enough to decide whether to wait or switch model.
function humanDelay(ms: number): string {
    const left = Math.max(0, ms);
    const minutes = Math.floor(left / 60_000);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    if (days >= 1) return `${days}d ${hours % 24}h`;
    if (hours >= 1) return `${hours}h ${minutes % 60}m`;
    return `${minutes}m`;
}
