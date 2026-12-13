/**
 * Draws a chat's goal form for the app popup from its model: the text field, what the goal is doing now and the buttons that fit.
 *
 * The pure half of agent.goalPopup (docs/draw-functions.md): it reads nothing and decides nothing, so a design
 * board or a test draws the form with a model written by hand. The form sends the pressed button back to
 * agent.goalPopup as `action`.
 * @param opts.agentId Chat whose goal it is: the form sends it along.
 * @param opts.form The form: its state, the text, the line about what the goal is doing, the buttons in order and the checks-per-turn choice.
 * @param opts.problem Said instead of the form when it cannot be shown: "Not your chat.", "No chat ab.".
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Chat whose goal it is: the form sends it along. */
    agentId: string;
    /** The form; absent when `problem` is said instead. */
    form?: {
        /** What the goal is doing, as a mark for scripts and tests: new, running, paused, reached or stopped. */
        state: "new" | "running" | "paused" | "reached" | "stopped";
        /** Text in the field: the goal, or what the person typed and was not saved. */
        statement: string;
        /** Why the pressed button was refused: "Write the goal first." */
        notice?: string;
        /** One line under the field about the goal now, with its dot: "Running. Last check: continue — tests are still red". Absent without a goal. */
        now?: { dot: "idle" | "running" | "done" | "warning"; text: string };
        /** The buttons before Remove, in order: the action each sends, its label, weight and tooltip. */
        buttons: Array<{ action: "start" | "save" | "pause"; label: string; tone: "primary" | "ghost"; title: string }>;
        /** There is a goal to delete: a Remove button after the others. */
        remove: boolean;
        /** Checks per turn chosen in the select: "3". */
        iterations: string;
        /** The choices of that select, in order: ["1", "2", "3", "5", "10"]. */
        steps: string[];
    };
    /** Said instead of the form when it cannot be shown: "Not your chat.", "No chat ab.". */
    problem?: string;
}): string {
    const esc = (text: unknown) => ctx.fns.w.escape({ text: String(text ?? "") });
    const form = opts.form;
    if (!form) return ctx.fns.ui.popupContent({ title: "Goal", html: `<p class="text-sm text-error">${esc(opts.problem)}</p>` });
    const button = (action: string, label: string, tone: "primary" | "ghost", title: string) =>
        ctx.fns.w.button({ label, tone, size: "md", submit: { name: "action", value: action }, title, marks: { action: `goal-${action}` } });
    const html = `<form hx-popup="agent.goalPopup" hx-popup-params='${esc(JSON.stringify({ agentId: opts.agentId }))}' class="space-y-3" data-goal-state="${form.state}">
  <p class="text-xs leading-5 text-muted">Say what must be true when the work is done. The agent keeps going until a checker agrees it is.</p>
  ${ctx.fns.w.textarea({ name: "statement", label: "Done when…", value: form.statement, rows: 4, maxlength: 2000, placeholder: "e.g. All tests pass and the fix is pushed to main" })}
  ${form.notice ? `<p class="text-xs text-error" role="alert">${esc(form.notice)}</p>` : ""}
  ${form.now ? `<p class="flex items-start gap-2 text-xs leading-5 text-muted" data-goal-now><span class="flex h-5 shrink-0 items-center">${ctx.fns.w.dot({ state: form.now.dot })}</span><span class="min-w-0">${esc(form.now.text)}</span></p>` : ""}
  <div class="flex flex-wrap items-center gap-2">
    ${form.buttons.map(b => button(b.action, b.label, b.tone, b.title)).join("")}
    ${form.remove ? button("remove", "Remove", "ghost", "Delete the goal") : ""}
    <label class="ml-auto flex items-center gap-1.5 text-xs text-muted" title="How many times in one turn the checker may send the agent back to work">up to ${ctx.fns.w.select({ name: "iterations", options: form.steps, value: form.iterations, label: "Checks per turn" })} checks a turn</label>
  </div>
</form>`;
    return ctx.fns.ui.popupContent({ title: "Goal", html });
}
