type Model = Parameters<Context["fns"]["agent"]["goalPopupDraw"]>[0];
type Form = NonNullable<Model["form"]>;
type Opts = {
    /** Chat whose goal is shown. */
    agentId: string;
    /** The pressed button: start (save and run), save (save, running or not as it was), pause (keep the goal, stop holding the agent to it), remove (delete it). Omit to only show the form. */
    action?: "start" | "save" | "pause" | "remove";
    /** Goal text from the form, up to 2000 characters. */
    statement?: string;
    /** How many times a turn the checker may send the agent back. @default 3 @minimum 1 @maximum 10 */
    iterations?: string | number;
    /** Return the model instead of drawing it — a test reads the words, not the HTML (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/**
 * Shows a chat's goal in the app popup: write what must be true, press Start, and the agent works until a checker agrees.
 *
 * Opened by the target icon in the message box (agent.goalBadge) or the Work card of the chat panel. Draws one text
 * field, what the goal is doing now (running, paused, reached, or why the checker stopped) and the buttons that fit
 * that state: Start for a goal that is not running, Save and Pause for a running one, Remove for any. Called with
 * `action` it changes the goal through agent.setGoal and answers an empty body, which closes the popup; a refused
 * action (an empty goal) draws the form again with the reason. Use agent.setGoal directly when no page is needed.
 *
 * The main function of the pair (docs/draw-functions.md): it answers agent.goalPopupDraw of the form's model as the
 * popup's HTML; with `onlyModel: true` it returns the model itself — after applying the action — and null where the
 * popup closes instead (an action that was applied).
 * @param opts.agentId Chat whose goal is shown.
 * @param opts.action The pressed button: start (save and run), save (save, running or not as it was), pause (keep the goal, stop holding the agent to it), remove (delete it). Omit to only show the form.
 * @param opts.statement Goal text from the form, up to 2000 characters.
 * @param opts.iterations How many times a turn the checker may send the agent back. @default 3 @minimum 1 @maximum 10
 * @param opts.onlyModel Return the model instead of drawing it. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model | null>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<Response>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<Response | Model | null> {
    const model = await read();
    if (opts.onlyModel) return model;
    // No model: the action was applied and the popup closes (an empty answer).
    return new Response(model ? ctx.fns.agent.goalPopupDraw(model) : "", { headers: { "content-type": "text/html; charset=utf-8" } });

    async function read(): Promise<Model | null> {
        const agentId = String(opts.agentId ?? "");
        if (!agentId || !(await ctx.fns.jobs.canSee({ agentId }))) return { agentId, problem: "Not your chat." };
        const load = async () => (ctx.state as any).agent?.[agentId] ?? await ctx.fns.session.load({ id: agentId });
        let agent = await load();
        if (!agent) return { agentId, problem: `No chat ${agentId}.` };

        let goal: any = agent.goal ?? null;
        let draft = opts.statement == null ? String(goal?.statement ?? "") : String(opts.statement);
        const iterations = Math.max(1, Math.min(10, Math.floor(Number(opts.iterations ?? goal?.maxIterations ?? 3)) || 3));
        let notice = "";
        if (opts.action) {
            const text = draft.trim();
            try {
                if (opts.action === "remove") await ctx.fns.agent.setGoal({ id: agentId, statement: "" });
                else if (opts.action === "pause") await ctx.fns.agent.setGoal({ id: agentId, statement: text || String(goal?.statement ?? ""), iterations, enabled: false });
                else if (!text) notice = "Write the goal first.";
                else await ctx.fns.agent.setGoal({ id: agentId, statement: text, iterations, enabled: opts.action === "start" || goal?.enabled === true });
                // Done: an empty answer closes the popup (ui/popup.js); the target icon and the chat show the result.
                if (!notice) return null;
            } catch (error: any) { notice = `Could not save: ${error?.message ?? error}`; }
            agent = await load();
            goal = agent?.goal ?? null;
        }

        const has = !!String(goal?.statement ?? "").trim();
        const running = has && goal.enabled === true;
        const status = String(goal?.status ?? "active");
        const last = Array.isArray(goal?.checks) ? goal.checks[goal.checks.length - 1] : null;
        const reason = last?.reason ? ` — ${String(last.reason).slice(0, 240)}` : "";
        // What the goal is doing now, in one line.
        const now: Form["now"] = !has ? undefined
            : running ? { dot: "running", text: last ? `Running. Last check: ${String(last.status).replace(/_/g, " ")}${reason}` : "Running. The checker looks each time the agent wants to stop." }
            : status === "achieved" ? { dot: "done", text: `Reached${reason}` }
            : status === "active" ? { dot: "idle", text: "Paused. Start to continue." }
            : { dot: "warning", text: `Stopped: ${status.replace(/_/g, " ")}${reason}` };
        const state: Form["state"] = !has ? "new" : running ? "running" : status === "achieved" ? "reached" : status === "active" ? "paused" : "stopped";
        // The buttons that fit the state: Save and Pause for a running goal, Start (and keeping the text) for any other.
        const buttons: Form["buttons"] = running
            ? [{ action: "save", label: "Save", tone: "primary", title: "Save the text; the goal keeps running — ⌘/Ctrl+Enter" },
                { action: "pause", label: "Pause", tone: "ghost", title: "Keep the goal but stop holding the agent to it" }]
            : [{ action: "start", label: state === "new" ? "Start" : state === "paused" ? "Resume" : "Start again", tone: "primary", title: "The agent starts working toward the goal now — ⌘/Ctrl+Enter" },
                { action: "save", label: "Save without starting", tone: "ghost", title: "Keep the text for later" }];
        const steps = [...new Set([1, 2, 3, 5, 10, iterations])].sort((a, b) => a - b).map(String);
        return { agentId, form: { state, statement: draft, ...(notice ? { notice } : {}), ...(now ? { now } : {}), buttons, remove: has, iterations: String(iterations), steps } };
    }
}
