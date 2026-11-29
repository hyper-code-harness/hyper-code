type Model = Parameters<Context["fns"]["agent"]["goalBadgeDraw"]>[0];
type Opts = {
    /** Chat whose goal is drawn. */
    agentId: string;
    /** Return the model instead of drawing it — a test reads the words, not the HTML (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/**
 * Draws the goal button of a chat's message box: a target icon that opens the goal editor.
 *
 * The main function of the pair (docs/draw-functions.md): checks who may see the chat, reads its goal, says the
 * state and the tooltip, and returns agent.goalBadgeDraw of that model; with `onlyModel: true` it returns the model
 * itself (null when the chat may not be seen). Use in the composer meters, beside the subagents and background-jobs
 * badges. Always the target icon, so a goal can be set from the same place: grey while the chat has no goal or the
 * goal is off (paused, reached, stopped by the checker), blue while the goal is active (colour only, no
 * background). The tooltip says the state and the goal. A click opens agent.goalPopup.
 * @param opts.agentId Chat whose goal is drawn.
 * @param opts.onlyModel Return the model instead of drawing it. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model | null>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<string>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<string | Model | null> {
    const model = await read();
    return opts.onlyModel ? model : model ? ctx.fns.agent.goalBadgeDraw(model) : "";

    async function read(): Promise<Model | null> {
        const agentId = String(opts.agentId ?? "");
        if (!agentId || !(await ctx.fns.jobs.canSee({ agentId }))) return null;
        const agent = (ctx.state as any).agent?.[agentId] ?? await ctx.fns.session.load({ id: agentId });
        if (!agent) return null;
        const goal: any = agent.goal;
        const statement = String(goal?.statement ?? "").trim();
        // Always there, so a goal can be set from the same place: grey while the chat has no goal.
        if (!statement) return { agentId, status: "none", label: "No goal — click to set one" };
        const stored = String(goal.status ?? "active");
        // Running: the checker will hold the agent to it — the only state drawn in colour. Otherwise grey, and the
        // tooltip says why it is off: paused by the person, reached, or the checker's last verdict.
        const state = goal.enabled ? "active" : stored === "achieved" ? "reached" : stored === "active" ? "paused" : stored.replace(/_/g, " ");
        const short = statement.length > 140 ? statement.slice(0, 139) + "…" : statement;
        return {
            agentId,
            status: state.replace(/ /g, "-"),
            label: `Goal ${state}: ${short} — click to edit`,
            ...(goal.enabled ? { tone: "info" as const } : {}),
        };
    }
}
