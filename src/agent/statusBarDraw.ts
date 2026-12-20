/**
 * Draws the status of a chat run from its model — the quiet badge in its live region, or the composer's stop control.
 *
 * The pure half of agent.renderStatusBar (docs/draw-functions.md): it reads nothing, takes no clock and decides
 * nothing, so a design board or a test draws every state with a model written by hand. The model is one of two
 * pieces: the status region (`part` absent or "status") with at most one badge, or the stop control
 * (`part: "stop"`), which is the send button while the chat is idle.
 * @param opts.agentId Chat whose statusbar route and stop action the markup addresses.
 * @param opts.part Which piece: "status" (the region) or "stop" (the composer's control). @default "status"
 * @param opts.busy Stop control only: a run is in progress or queued — stop instead of send.
 * @param opts.running Status region only: a turn is in progress — the chat header turns its icon ring.
 * @param opts.every Status region only: seconds between watchdog refreshes of the region.
 * @param opts.badge Status region only: the one unusual thing to say — its words, colour and tooltip.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Chat whose stop action the control addresses. */
    agentId: string;
    /** The composer's control. */
    part: "stop";
    /** A run is in progress or queued — stop instead of send. */
    busy: boolean;
    /** Default follow-up action while running: "queue" (default) or "steer". */
    followUpMode?: "queue" | "steer";
} | {
    /** Chat whose statusbar route the region re-fetches. */
    agentId: string;
    /** The status region. @default "status" */
    part?: "status";
    /** A turn is in progress — the chat header turns its icon ring. */
    running: boolean;
    /** Seconds between watchdog refreshes of the region: 5 while busy, 30 when idle. */
    every: number;
    /** The one unusual thing to say; absent for an idle chat and for a normal run. */
    badge?: {
        /** On the badge: "quiet 1m", "queued · 1.5s", "parked · 3d 16h", "error: boom". */ text: string;
        /** Colour: warning, or danger for an error. */ tone: types.w.Tone;
        /** Tooltip with the exact numbers: "running 3m · 3 tool calls · last event 90s ago". */ tip: string;
    };
}): string {
    const w = ctx.fns.w;
    const id = encodeURIComponent(opts.agentId);
    if (opts.part === "stop") {
        if (!opts.busy) return w.sendButton({ running: false });
        const defaultMode = opts.followUpMode === "steer" ? "steer" : "queue";
        const oppositeMode = defaultMode === "queue" ? "steer" : "queue";
        const queueBtn = w.button({
            label: "Queue",
            size: "sm",
            tone: defaultMode === "queue" ? "primary" : "neutral",
            submit: { name: "mode", value: "queue" },
            title: defaultMode === "queue"
                ? "Queue for next turn · Enter (⌘Enter / Ctrl+Enter to steer)"
                : "Queue for next turn · ⌘Enter / Ctrl+Enter",
            marks: { action: "queue-send", entity: "agent", id: opts.agentId },
            attrs: {
                "data-submit-mode": "queue",
                ...(defaultMode === "queue" ? { "data-default-mode": "queue" } : { "data-opposite-mode": "queue" }),
                "aria-label": "Queue message for next turn",
            },
        });
        const steerBtn = w.button({
            label: "Steer",
            size: "sm",
            tone: defaultMode === "steer" ? "primary" : "neutral",
            submit: { name: "mode", value: "steer" },
            title: defaultMode === "steer"
                ? "Steer active turn immediately · Enter (⌘Enter / Ctrl+Enter to queue)"
                : "Steer active turn immediately · ⌘Enter / Ctrl+Enter",
            marks: { action: "steer-send", entity: "agent", id: opts.agentId },
            attrs: {
                "data-submit-mode": "steer",
                ...(defaultMode === "steer" ? { "data-default-mode": "steer" } : { "data-opposite-mode": "steer" }),
                "aria-label": "Steer active turn immediately",
            },
        });
        const toggleBtn = w.iconButton({
            icon: "arrows-left-right",
            size: 24,
            label: `Default while running: ${defaultMode === "queue" ? "Queue" : "Steer"} — click to switch to ${oppositeMode === "queue" ? "Queue" : "Steer"}`,
            action: { post: `/agent/${id}/follow-up-mode`, swap: "none" },
            marks: { action: "toggle-follow-up-mode", entity: "agent", id: opts.agentId },
        });
        const stopBtn = w.sendButton({ running: true, stop: { post: `/agent/${id}/stop`, swap: "none" }, marks: { action: "stop", entity: "agent", id: opts.agentId } });
        const ordered = defaultMode === "queue" ? `${queueBtn}${steerBtn}` : `${steerBtn}${queueBtn}`;
        return `${toggleBtn}${ordered}${stopBtn}`;
    }
    // A live region: the shared stream tells it when its agent moved, and the interval is only a watchdog.
    return ctx.fns.ui.live({
        id: "status-bar",
        url: `/agent/${id}/statusbar`,
        topic: `agent:${opts.agentId}`,
        every: opts.every,
        // data-agent-running lets the chat header turn its icon ring while the run lasts.
        attrs: `class="${w.mix({ mixes: [{ layout: "row", gap: "s2" }] })}"${opts.running ? " data-agent-running" : ""}`,
        html: opts.badge ? w.tooltip({ label: opts.badge.tip, html: w.badge({ text: opts.badge.text, tone: opts.badge.tone }) }) : "",
    });
}
