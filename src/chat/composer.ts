type Model = Parameters<Context["fns"]["chat"]["composerDraw"]>[0];
type Opts = {
    /** Chat whose message box is drawn. */
    agentId: string;
    /** Return the model instead of drawing it — a test reads the parts, not the HTML (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/**
 * Draws the message box of a chat: the text field, the model and effort chips, the goal, plan, subagents, jobs and
 * context meters, the prompt inject, plugin tools ($chattool_) and the send or stop control.
 *
 * The main function of a page made of parts (docs/draw-functions.md): it gathers the model of every part by calling
 * that part's main function with `onlyModel: true` and returns chat.composerDraw of the whole; with
 * `onlyModel: true` it returns that model (null for an unknown agent). Used by ui.chatColumn; each part is also
 * re-fetched alone by its live region.
 * @param opts.agentId Chat whose message box is drawn.
 * @param opts.onlyModel Return the model instead of drawing it. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model | null>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<string>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<string | Model | null> {
    const model = await read();
    return opts.onlyModel ? model : model ? await ctx.fns.chat.composerDraw(model) : "";

    async function tools(): Promise<string[]> {
        const context = await ctx.fns.chat.buildRenderContext({ agentId: String(opts.agentId ?? "") });
        return context ? await ctx.fns.chat.renderParts({ kind: "tool", context }) : [];
    }

    async function read(): Promise<Model | null> {
        const agentId = String(opts.agentId ?? "");
        const part = { agentId, onlyModel: true } as const;
        // No chips means no such agent: there is no box to draw.
        const chip = await ctx.fns.chat.modelChip(part);
        if (!chip) return null;
        // The prompt inject is not a model yet: its trigger and popover come as markup (chat.promptInject).
        const inject = await ctx.fns.chat.promptInject({ agentId });
        return {
            agentId, chip,
            goal: await ctx.fns.agent.goalBadge(part),
            plan: await ctx.fns.agent.planBadge(part),
            team: await ctx.fns.agent.teamBadge(part),
            jobs: await ctx.fns.jobs.badge(part),
            ring: await ctx.fns.chat.contextRing(part),
            stop: await ctx.fns.agent.renderStatusBar({ ...part, part: "stop" }),
            queue: await ctx.fns.agent.queueTray(part),
            // A custom or switched-off inject takes a line above the text; the instance default is a quiet icon.
            inject: { above: inject.mode !== "global", trigger: inject.trigger, panel: inject.panel },
            // Plugin tools before send ($chattool_ files, e.g. dictation's microphone), each already drawn.
            tools: await tools(),
        };
    }
}
