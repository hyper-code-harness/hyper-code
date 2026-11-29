/**
 * Draws the chat input's background-jobs badge from the number of running jobs the caller gives.
 *
 * The drawing half of jobs.badge: it reads nothing, so a design board or a test draws it with a literal number.
 * An hourglass icon with the count; empty when nothing runs. A click opens jobs.popup.
 * @param opts.agentId Chat whose jobs popup the badge opens.
 * @param opts.running Number of background commands of the chat still running; 0 draws nothing.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Chat whose jobs popup the badge opens. */
    agentId: string;
    /** Number of background commands of the chat still running; 0 draws nothing. */
    running: number;
}): string {
    const agentId = String(opts.agentId ?? "");
    const n = Number(opts.running) || 0;
    if (!n) return "";
    const label = `${n} job${n === 1 ? "" : "s"}`;
    return ctx.fns.w.iconButton({
        icon: "hourglass-medium",
        label: `${label} running in the background — click to see or stop`,
        badge: n,
        action: { popup: { method: "jobs.popup", params: { agentId } } },
        marks: { action: "jobs", entity: "agent", id: agentId },
    });
}
