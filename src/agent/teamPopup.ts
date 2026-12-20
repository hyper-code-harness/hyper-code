type Model = Parameters<Context["fns"]["agent"]["teamPopupDraw"]>[0];
type Opts = {
    /** Parent agent (chat) whose subagents are shown. */
    agentId: string;
    /** Stop this working child first, then show the list. */
    stop?: string;
    /** Return the model instead of drawing it — a test reads the words, not the HTML (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/**
 * Opens the subagents of a chat in the app popup: each delegated child with its state, plan progress, current task
 * and last summary, a link to its chat and Stop for the ones still working.
 *
 * Opened by the robot badge in the chat input. Lists direct team children (agent.team), working ones first, then up
 * to 8 finished ones. Stop goes through agent.stopMember (the child is marked blocked and the parent is told). Refused
 * for a chat the signed-in person may not see (jobs.canSee).
 *
 * The main function of the pair (docs/draw-functions.md): it answers agent.teamPopupDraw of the list's model as the
 * popup's HTML; with `onlyModel: true` it returns the model itself, after stopping the child when asked.
 * @param opts.agentId Parent agent (chat) whose subagents are shown.
 * @param opts.stop Stop this working child first, then show the list.
 * @param opts.onlyModel Return the model instead of drawing it. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<Response>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<Response | Model> {
    const model = await read();
    return opts.onlyModel ? model : new Response(ctx.fns.agent.teamPopupDraw(model), { headers: { "content-type": "text/html; charset=utf-8" } });

    async function read(): Promise<Model> {
        const agentId = String(opts.agentId ?? "");
        if (!agentId || !(await ctx.fns.jobs.canSee({ agentId }))) return { agentId, title: "Subagents", problem: "Not your chat." };
        const agent = (ctx.state as any).agent?.[agentId] ?? await ctx.fns.session.load({ id: agentId });
        if (!agent) return { agentId, title: "Subagents", problem: `No chat ${agentId}.` };

        let notice = "";
        if (opts.stop) {
            try { await ctx.fns.agent.stopMember({ agent, member: String(opts.stop) }); notice = `Stopped ${opts.stop}.`; }
            catch (error: any) { notice = `Could not stop ${opts.stop}: ${error?.message ?? error}`; }
        }

        const team = await ctx.fns.agent.team({ agent });
        const working = (m: (typeof team)[number]) => m.status === "working" || m.runState === "running";
        // When each child was created: a working one ticks from it, a finished one says how long it took.
        const times = new Map(((await ctx.fns.procs.db.select({ sql: "SELECT id, created_at FROM agents WHERE parent_id = ?", params: [agentId] })) as Array<{ id: string; created_at: number }>).map((r) => [String(r.id), Number(r.created_at)]));
        const short = (ms: number) => ms < 60_000 ? `${Math.max(0, Math.round(ms / 1000))}s` : `${Math.floor(ms / 60_000)}m ${String(Math.round(ms / 1000) % 60).padStart(2, "0")}s`;
        const row = (m: (typeof team)[number]): NonNullable<Model["rows"]>[number] => {
            const tasks: any[] = Array.isArray(m.plan?.tasks) ? m.plan.tasks : [];
            const done = tasks.filter((t) => t.status === "done" || t.status === "skipped").length;
            const active = tasks.find((t) => t.status === "active");
            const live = working(m);
            const since = times.get(m.id) ?? 0;
            return {
                id: m.id, name: m.title || m.id, tip: String(m.title ?? ""),
                state: live ? "running" : m.status === "failed" || m.status === "blocked" ? "error" : "done",
                ...(live && since ? { since } : { time: m.updatedAt && since ? short(m.updatedAt - since) : "" }),
                doing: live ? (active?.title ?? "working") : `${m.status}${m.summary ? ` · ${m.summary}` : ""}`,
                plan: tasks.length ? `${done}/${tasks.length}` : "",
            };
        };
        // Working ones first, then up to 8 finished ones, the latest first.
        const live = team.filter(working);
        const rest = team.filter((m) => !working(m)).slice(-8).reverse();
        return { agentId, title: live.length ? `Subagents · ${live.length} working` : "Subagents", ...(notice ? { notice } : {}), rows: [...live, ...rest].map(row) };
    }
}
