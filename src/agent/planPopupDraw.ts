/**
 * Draws a chat's plan for the app popup from its model: the to-do list, or the words said instead of it.
 *
 * The pure half of agent.planPopup (docs/draw-functions.md): it reads nothing and decides nothing, so a design
 * board or a test draws the popup with a model written by hand. The list itself is w.todo.
 * @param opts.title Title of the popup: the plan's name, or "Plan".
 * @param opts.todo The list as w.todo takes it: the tasks in the plan's order, what the list is doing, the footer line and buttons, the words of an empty list, and `now` for a running clock.
 * @param opts.problem Said instead of the list when it cannot be shown: "Not your chat", "No chat ab".
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Title of the popup: the plan's name, or "Plan". */
    title: string;
    /** The list as w.todo takes it: the tasks in the plan's order, what the list is doing, the footer line and buttons, the words of an empty list, and `now` for a running clock. */
    todo?: Parameters<Context["fns"]["w"]["todo"]>[0];
    /** Said instead of the list when it cannot be shown: "Not your chat", "No chat ab". */
    problem?: string;
}): string {
    // The list sits closer to the popup's edges than plain content does: its rows carry their own padding, so the
    // marks — not the row backgrounds — line up with the popup's title.
    const html = opts.todo ? `<div class="-m-2">${ctx.fns.w.todo(opts.todo)}</div>` : ctx.fns.w.empty({ title: opts.problem ?? "", tone: "danger" });
    return ctx.fns.ui.popupContent({ title: opts.title, html });
}
