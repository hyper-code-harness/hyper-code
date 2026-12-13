/**
 * Draws the plan element of a chat's message box from its model: the count, the colour and the words are final.
 *
 * The pure half of agent.planBadge (docs/draw-functions.md): it reads nothing and decides nothing, so a design
 * board or a test draws every state with a model written by hand. With `count` it is a count pill ("2/4");
 * without one, a quiet list icon. A click opens agent.planPopup.
 * @param opts.agentId Chat whose plan popup the element opens.
 * @param opts.status State of the plan, kept on the element for automation: none, working, waiting, paused or done.
 * @param opts.title Tooltip and accessible name: "Release · 1 of 3 tasks done · now: Test it — click to open".
 * @param opts.count Finished and all tasks, "2/4"; absent when the chat has no plan.
 * @param opts.tone Colour of the pill: info while working, success when done, neutral otherwise.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Chat whose plan popup the element opens. */
    agentId: string;
    /** State of the plan, kept on the element for automation: none, working, waiting, paused or done. */
    status: string;
    /** Tooltip and accessible name: "Release · 1 of 3 tasks done · now: Test it — click to open". */
    title: string;
    /** Finished and all tasks, "2/4"; absent when the chat has no plan. */
    count?: string;
    /** Colour of the pill: info while working, success when done, neutral otherwise. */
    tone?: types.w.Tone;
}): string {
    const action = { popup: { method: "agent.planPopup", params: { agentId: opts.agentId } } };
    const marks = { action: "plan", entity: "agent", id: opts.agentId, status: opts.status };
    return opts.count
        // The same shape as every other meter of the message box (the alarm with its time): an icon and a short
        // text, no frame; the state only tints the icon.
        ? ctx.fns.w.button({ label: opts.count, icon: "list-checks", tone: "ghost", title: opts.title, action, marks, attrs: { "aria-label": opts.title, "data-meter": "", ...(opts.tone && opts.tone !== "neutral" ? { "data-tint": opts.tone } : {}) } })
        : ctx.fns.w.iconButton({ icon: "list-checks", label: opts.title, action, marks });
}
