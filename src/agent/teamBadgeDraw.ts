/**
 * Draws the chat input's subagents badge from its model: the number and the words are final.
 *
 * The pure half of agent.teamBadge (docs/draw-functions.md): it reads nothing and decides nothing, so a design
 * board or a test draws it with a model written by hand. A robot icon with the count; a click opens agent.teamPopup.
 * @param opts.agentId Parent chat whose team popup the badge opens.
 * @param opts.count Number on the badge: delegated children still working.
 * @param opts.label Tooltip and accessible name: "2 subagents working — click to see or stop".
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Parent chat whose team popup the badge opens. */
    agentId: string;
    /** Number on the badge: delegated children still working. */
    count: number;
    /** Tooltip and accessible name: "2 subagents working — click to see or stop". */
    label: string;
}): string {
    return ctx.fns.w.iconButton({
        icon: "robot",
        label: opts.label,
        badge: opts.count,
        action: { popup: { method: "agent.teamPopup", params: { agentId: opts.agentId } } },
        marks: { action: "team", entity: "agent", id: opts.agentId },
    });
}
