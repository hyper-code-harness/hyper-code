type Model = Parameters<Context["fns"]["agent"]["teamBadgeDraw"]>[0];
type Opts = {
    /** Parent agent (chat) whose subagents are counted. */
    agentId: string;
    /** Return the model instead of drawing it — a test reads the words, not the HTML (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/**
 * Draws the chat input's subagents badge: a robot icon with the number of the chat's delegated children still working.
 *
 * The main function of the pair (docs/draw-functions.md): checks who may see the chat (jobs.canSee), counts its
 * direct team children (agent.delegate) that have not finished, and returns agent.teamBadgeDraw of that model; with
 * `onlyModel: true` it returns the model itself. Shown in the chat input next to the background-jobs badge; nothing
 * is drawn (the model is null) while nobody works or the chat may not be seen. A click opens agent.teamPopup with
 * the list, progress and Stop. Re-fetched by its live region (GET /agent/:id/team-badge) when the team changes
 * (events.refreshAgentMeta with section team signals the parent's topic).
 * @param opts.agentId Parent agent (chat) whose subagents are counted.
 * @param opts.onlyModel Return the model instead of drawing it. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model | null>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<string>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<string | Model | null> {
    const model = await read();
    return opts.onlyModel ? model : model ? ctx.fns.agent.teamBadgeDraw(model) : "";

    async function read(): Promise<Model | null> {
        const agentId = String(opts.agentId ?? "");
        if (!agentId || !(await ctx.fns.jobs.canSee({ agentId }))) return null;
        const agent = (ctx.state as any).agent?.[agentId] ?? await ctx.fns.session.load({ id: agentId });
        if (!agent) return null;
        const team = await ctx.fns.agent.team({ agent });
        const n = team.filter((m) => m.status === "working" || m.runState === "running").length;
        if (!n) return null;
        return { agentId, count: n, label: `${n} subagent${n === 1 ? "" : "s"} working — click to see or stop` };
    }
}
