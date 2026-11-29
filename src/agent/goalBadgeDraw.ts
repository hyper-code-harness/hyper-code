/**
 * Draws the goal button of a chat's message box from its model: the words and the colour are final.
 *
 * The pure half of agent.goalBadge (docs/draw-functions.md): it reads nothing and decides nothing, so a design
 * board or a test draws every state with a model written by hand. Always a target icon; a click opens
 * agent.goalPopup.
 * @param opts.agentId Chat whose goal editor the button opens.
 * @param opts.status State of the goal, kept on the button for automation: none, active, paused, reached or the checker's verdict.
 * @param opts.label Tooltip and accessible name: "Goal active: Ship v2 — click to edit".
 * @param opts.tone Colour of the icon: info while the goal is active; absent (grey) otherwise.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Chat whose goal editor the button opens. */
    agentId: string;
    /** State of the goal, kept on the button for automation: none, active, paused, reached or the checker's verdict. */
    status: string;
    /** Tooltip and accessible name: "Goal active: Ship v2 — click to edit". */
    label: string;
    /** Colour of the icon: info while the goal is active; absent (grey) otherwise. */
    tone?: types.w.Tone;
}): string {
    return ctx.fns.w.iconButton({
        icon: "target",
        label: opts.label,
        tone: opts.tone,
        action: { popup: { method: "agent.goalPopup", params: { agentId: opts.agentId } } },
        marks: { action: "goal", entity: "agent", id: opts.agentId, status: opts.status },
    });
}
