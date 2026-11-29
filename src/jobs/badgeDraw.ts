/**
 * Draws the chat input's background-jobs badge from its model: the number and the words are final.
 *
 * The pure half of jobs.badge (docs/draw-functions.md): it reads nothing and decides nothing, so a design board or
 * a test draws it with a model written by hand. An hourglass icon with the count; a click opens jobs.popup.
 * @param opts.agentId Chat whose jobs popup the badge opens.
 * @param opts.count Number on the badge: background commands of the chat still running.
 * @param opts.label Tooltip and accessible name: "2 jobs running in the background — click to see or stop".
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Chat whose jobs popup the badge opens. */
    agentId: string;
    /** Number on the badge: background commands of the chat still running. */
    count: number;
    /** Tooltip and accessible name: "2 jobs running in the background — click to see or stop". */
    label: string;
}): string {
    return ctx.fns.w.iconButton({
        icon: "hourglass-medium",
        label: opts.label,
        badge: opts.count,
        action: { popup: { method: "jobs.popup", params: { agentId: opts.agentId } } },
        marks: { action: "jobs", entity: "agent", id: opts.agentId },
    });
}
