type Model = Parameters<Context["fns"]["agent"]["planBadgeDraw"]>[0];
type Opts = {
    /** Chat whose plan is drawn. */
    agentId: string;
    /** Return the model instead of drawing it — a test reads the words, not the HTML (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/**
 * Draws the plan of a chat in its message box as one small element: the count of finished tasks ("2/4") that opens the to-do list.
 *
 * The main function of the pair (docs/draw-functions.md): checks who may see the chat, reads its plan
 * (session.plan), says the count, the colour and the tooltip, and returns agent.planBadgeDraw of that model; with
 * `onlyModel: true` it returns the model itself (null when the chat may not be seen). Blue while a task is being
 * worked on, grey when the plan is paused or waits, green when every task is done; the tooltip names the plan and
 * the current task. Without a plan it is a quiet list icon that opens an empty list. A click opens agent.planPopup.
 * @param opts.agentId Chat whose plan is drawn.
 * @param opts.onlyModel Return the model instead of drawing it. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model | null>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<string>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<string | Model | null> {
    const model = await read();
    return opts.onlyModel ? model : model ? ctx.fns.agent.planBadgeDraw(model) : "";

    async function read(): Promise<Model | null> {
        const agentId = String(opts.agentId ?? "");
        if (!agentId || !(await ctx.fns.jobs.canSee({ agentId }))) return null;
        const agent = (ctx.state as any).agent?.[agentId] ?? await ctx.fns.session.load({ id: agentId });
        if (!agent) return null;
        const plan: any = agent?.scratchpad?.plan;
        const tasks: any[] = Array.isArray(plan?.tasks) ? plan.tasks : [];
        if (!tasks.length) return { agentId, status: "none", title: "No plan — click to add tasks" };
        // Closed = done or skipped: a skipped task counts as finished work and is never "now".
        const closed = (t: any) => t.status === "done" || t.status === "skipped";
        const done = tasks.filter(closed).length;
        const skipped = tasks.filter(t => t.status === "skipped").length;
        const active = tasks.find(t => t.status === "active");
        const status = done === tasks.length ? "done" : plan.pausedAt ? "paused" : active ? "working" : "waiting";
        const what = status === "done" ? "all done" : status === "paused" ? `paused at: ${active?.title ?? tasks.find(t => !closed(t))?.title ?? ""}` : `now: ${active?.title ?? tasks.find(t => !closed(t))?.title ?? ""}`;
        const name = String(plan.title || "Plan");
        return {
            agentId, status,
            count: `${done}/${tasks.length}`,
            tone: status === "done" ? "success" : status === "working" ? "info" : "neutral",
            title: `${name} · ${done} of ${tasks.length} tasks done${skipped ? ` (${skipped} skipped)` : ""} · ${what.length > 120 ? what.slice(0, 119) + "…" : what} — click to open`,
        };
    }
}
