/**
 * Draws the status of a chat run — the quiet badge and its live region, or the stop control — from values the caller gives.
 *
 * The drawing half of agent.renderStatusBar: it reads nothing and takes the clock as `now`, so a design board or a
 * test draws every state with literal values. A normal run says nothing here; one badge says what is unusual: a
 * run quiet for over a minute, a queued start, a chat parked on a usage limit, the last error. The tooltip carries
 * the exact numbers. `part: "stop"` draws the send button's stop state instead.
 * @param opts.agentId Chat whose status is drawn; its statusbar route and stop action are addressed by it.
 * @param opts.now Current time in ms since epoch; durations are counted to it.
 * @param opts.part Which piece to draw: the status region or the composer's stop control. @default "status"
 * @param opts.runState Run state of the chat; "running" while a turn is in progress.
 * @param opts.runStartedAt When the current run started, ms since epoch. @default now
 * @param opts.nextRunAt When a queued run starts, ms since epoch; null when nothing is queued.
 * @param opts.lastEventAt Time of the chat's latest event, ms since epoch; a run with none for over a minute is "quiet".
 * @param opts.toolCalls Tool calls made since the run started; named in the tooltip of a quiet run. @default 0
 * @param opts.parked Parking on a usage limit: its message and when it lifts (resetsAt or wakeAt, ms since epoch).
 * @param opts.lastError Text of the last error of the chat, shown when nothing runs.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Chat whose status is drawn; its statusbar route and stop action are addressed by it. */
    agentId: string;
    /** Current time in ms since epoch; durations are counted to it. */
    now: number;
    /** Which piece to draw: the status region or the composer's stop control. @default "status" */
    part?: "status" | "stop";
    /** Run state of the chat; "running" while a turn is in progress. */
    runState?: string | null;
    /** When the current run started, ms since epoch. @default now */
    runStartedAt?: number | null;
    /** When a queued run starts, ms since epoch; null when nothing is queued. */
    nextRunAt?: number | null;
    /** Time of the chat's latest event, ms since epoch; a run with none for over a minute is "quiet". */
    lastEventAt?: number | null;
    /** Tool calls made since the run started; named in the tooltip of a quiet run. @default 0 */
    toolCalls?: number;
    /** Parking on a usage limit: its message and when it lifts (resetsAt or wakeAt, ms since epoch). */
    parked?: { message?: string; resetsAt?: number; wakeAt?: number } | null;
    /** Text of the last error of the chat, shown when nothing runs. */
    lastError?: string | null;
}): string {
    const agentId = opts.agentId;
    const now = opts.now;
    const running = opts.runState === "running";
    const queued = opts.nextRunAt != null;
    const w = ctx.fns.w;
    // One quiet badge says what is unusual; a normal run says nothing here (the arc around the stop button
    // and the clock after the tool row already say "running"). The tooltip carries the exact numbers.
    const badge = (text: string, tone: types.w.Tone, tip: string) => w.tooltip({ label: tip, html: w.badge({ text, tone }) });
    let statusBadge = "";
    if (running) {
        const elapsedMs = now - Number(opts.runStartedAt ?? now);
        const quiet = opts.lastEventAt != null ? Math.round((now - opts.lastEventAt) / 1000) : null;
        const tools = Number(opts.toolCalls ?? 0);
        const title = `running ${shortDuration(elapsedMs)} · ${tools} tool call${tools === 1 ? "" : "s"}${quiet != null ? ` · last event ${quiet}s ago` : ""}`;
        // Over a minute without a single event is worth a look: the run may be stuck on a slow model or a tool.
        if (quiet != null && quiet > 60) statusBadge = badge(`quiet ${shortDuration(quiet * 1000)}`, "warning", title);
    } else if (queued) {
        const waits = Math.max(0, (Number(opts.nextRunAt) - now) / 1000).toFixed(1);
        statusBadge = badge(`queued · ${waits}s`, "warning", `queued · starts in ${waits}s`);
    } else if (opts.parked) {
        const until = Number(opts.parked.resetsAt ?? opts.parked.wakeAt ?? 0);
        const left = until ? humanDelay(until - now) : null;
        statusBadge = badge(`parked${left ? ` · ${left}` : ""}`, "warning", `${opts.parked.message ?? "usage limit"} The agent will wake automatically.`);
    } else if (opts.lastError) {
        const err = String(opts.lastError);
        statusBadge = badge(`error: ${err.length > 40 ? err.slice(0, 40) + "…" : err}`, "danger", `${err} — send a message to retry`);
    }

    const url = `/agent/${encodeURIComponent(agentId)}/statusbar`;
    const busy = running || queued;
    const stopBtn = w.sendButton({ running: busy, stop: { post: `/agent/${encodeURIComponent(agentId)}/stop`, swap: "none" }, marks: { action: "stop", entity: "agent", id: agentId } });
    if (opts.part === "stop") return stopBtn;
    // A live region: the shared stream tells it when its agent moved, and the interval is only a watchdog. A
    // running agent keeps a short one so the elapsed counter stays honest; an idle one costs a request every half
    // minute instead of one per second — three widgets each polling once a second was what made a burst of clicks
    // queue behind the browser's six sockets.
    return ctx.fns.ui.live({
        id: "status-bar",
        url,
        topic: `agent:${agentId}`,
        every: busy ? 5 : 30,
        // data-agent-running lets the chat header turn its icon ring while the run lasts.
        attrs: `class="${w.mix({ mixes: [{ layout: "row", gap: "s2" }] })}"${running ? " data-agent-running" : ""}`,
        html: statusBadge,
    });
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
