/**
 * Draws the chat input's subagents badge from the number of working children the caller gives.
 *
 * The drawing half of agent.teamBadge: it reads nothing, so a design board or a test draws it with a literal
 * number. A robot icon with the count; empty when nobody works. A click opens agent.teamPopup.
 * @param opts.agentId Parent chat whose team popup the badge opens.
 * @param opts.working Number of delegated children still working; 0 draws nothing.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Parent chat whose team popup the badge opens. */
    agentId: string;
    /** Number of delegated children still working; 0 draws nothing. */
    working: number;
}): string {
    const agentId = String(opts.agentId ?? "");
    const n = Number(opts.working) || 0;
    if (!n) return "";
    const label = `${n} subagent${n === 1 ? "" : "s"} working`;
    return ctx.fns.w.iconButton({
        icon: "robot",
        label: `${label} — click to see or stop`,
        badge: n,
        action: { popup: { method: "agent.teamPopup", params: { agentId } } },
        marks: { action: "team", entity: "agent", id: agentId },
    });
}
