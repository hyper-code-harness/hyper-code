/**
 * Draws the goal button of a chat's message box from the goal the caller gives.
 *
 * The drawing half of agent.goalBadge: it reads nothing, so a design board or a test draws every state with a
 * literal goal. Always a target icon, so a goal can be set from the same place: grey while the chat has no goal or
 * the goal is off (paused, reached, stopped by the checker), blue while the goal is active. The tooltip says the
 * state and the goal. A click opens agent.goalPopup.
 * @param opts.agentId Chat whose goal editor the button opens.
 * @param opts.statement Text of the goal; empty draws the "no goal" button.
 * @param opts.status Stored status of the goal: active, achieved or the checker's verdict. @default "active"
 * @param opts.enabled True while the checker holds the agent to the goal. @default false
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Chat whose goal editor the button opens. */
    agentId: string;
    /** Text of the goal; empty draws the "no goal" button. */
    statement?: string;
    /** Stored status of the goal: active, achieved or the checker's verdict. @default "active" */
    status?: string;
    /** True while the checker holds the agent to the goal. @default false */
    enabled?: boolean;
}): string {
    const agentId = String(opts.agentId ?? "");
    const statement = String(opts.statement ?? "").trim();
    const edit = { popup: { method: "agent.goalPopup", params: { agentId } } };
    // Always there, so a goal can be set from the same place: grey while the chat has no goal.
    if (!statement) return ctx.fns.w.iconButton({ icon: "target", label: "No goal — click to set one", action: edit, marks: { action: "goal", entity: "agent", id: agentId, status: "none" } });
    const status = String(opts.status ?? "active");
    // Running: the checker will hold the agent to it — the only state drawn in colour. Otherwise grey, and the
    // tooltip says why it is off: paused by the person, reached, or the checker's last verdict.
    const state = opts.enabled ? "active" : status === "achieved" ? "reached" : status === "active" ? "paused" : status.replace(/_/g, " ");
    const short = statement.length > 140 ? statement.slice(0, 139) + "…" : statement;
    return ctx.fns.w.iconButton({
        icon: "target",
        label: `Goal ${state}: ${short} — click to edit`,
        tone: opts.enabled ? "info" : undefined,
        action: edit,
        marks: { action: "goal", entity: "agent", id: agentId, status: state.replace(/ /g, "-") },
    });
}
