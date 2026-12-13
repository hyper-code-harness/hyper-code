/**
 * Draws the chat input's background-jobs badge from its model: the number and the words are final.
 *
 * The pure half of jobs.badge (docs/draw-functions.md): it reads nothing and decides nothing, so a design board or
 * a test draws it with a model written by hand. An alarm with the next time (opens jobs.wakePopup) when `wake` is
 * given, then an hourglass icon with the count (opens jobs.popup) when `count` is.
 * @param opts.agentId Chat whose jobs popup the badge opens.
 * @param opts.count Number on the badge: background commands of the chat still running; absent = no hourglass.
 * @param opts.label Tooltip and accessible name: "2 jobs running in the background — click to see or stop".
 * @param opts.wake The chat's next wake-up: icon, short time on the button and tooltip; idle = nothing scheduled (dimmed); absent = no alarm.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Chat whose jobs popup the badge opens. */
    agentId: string;
    /** Number on the badge: background commands of the chat still running; absent = no hourglass. */
    count?: number;
    /** Tooltip and accessible name: "2 jobs running in the background — click to see or stop". */
    label?: string;
    /** The chat's next wake-up: icon, short time on the button ("14:05", "Mon 09:00"; absent for watches only) and tooltip; idle = nothing scheduled, drawn dimmed; absent = no alarm. */
    wake?: { icon: "alarm" | "repeat" | "eye"; text?: string; label: string; idle?: boolean };
}): string {
    const popup = { popup: { method: "jobs.wakePopup", params: { agentId: opts.agentId } } };
    const marks = { action: "wakeups", entity: "agent", id: opts.agentId };
    const wake = !opts.wake ? ""
        : opts.wake.text ? ctx.fns.w.button({ label: opts.wake.text, icon: opts.wake.icon, tone: "ghost", title: opts.wake.label, action: popup, marks, attrs: { "aria-label": opts.wake.label, "data-wake": "", "data-meter": "" } })
        : ctx.fns.w.iconButton({ icon: opts.wake.icon, label: opts.wake.label, action: popup, marks, ...(opts.wake.idle ? { attrs: { "data-idle": "" } } : {}) });
    if (!opts.count) return wake;
    return wake + ctx.fns.w.iconButton({
        icon: "hourglass-medium",
        label: opts.label ?? `${opts.count} running`,
        badge: opts.count,
        action: { popup: { method: "jobs.popup", params: { agentId: opts.agentId } } },
        marks: { action: "jobs", entity: "agent", id: opts.agentId },
    });
}
