/**
 * Draws the message box of a chat from its model: the text field with the model chips, the meters and the send control.
 *
 * The pure half of chat.composer (docs/draw-functions.md): it reads nothing and decides nothing — it places the
 * models of its parts through their own draws, each meter inside the live region that re-fetches it. A design
 * board or a test draws the whole box with one model written by hand.
 * @param opts.agentId Chat the box posts to; the live regions re-fetch their part by it.
 * @param opts.chip Model and effort chips, left under the text (chat.modelChipDraw).
 * @param opts.goal Goal button (agent.goalBadgeDraw); null when the reader may not see the chat.
 * @param opts.plan Plan count or list icon (agent.planBadgeDraw); null when the reader may not see the chat.
 * @param opts.team Subagents badge (agent.teamBadgeDraw); null while nobody works.
 * @param opts.jobs Background-jobs badge (jobs.badgeDraw); null while nothing runs.
 * @param opts.ring Context ring (chat.contextRingDraw); null before the first answer.
 * @param opts.stop Send or stop control (agent.statusBarDraw, its "stop" part).
 * @param opts.queue Pending follow-up message queue tray (agent.queueTrayDraw); empty or omitted when none are queued.
 * @param opts.inject Prompt inject (chat.promptInject): its trigger and popover as markup, and where the trigger sits.
 * @param opts.tools Plugin tools right before send ($chattool_ files), each drawn by chat.renderParts.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Chat the box posts to; the live regions re-fetch their part by it. */
    agentId: string;
    /** Model and effort chips, left under the text (chat.modelChipDraw). */
    chip: Parameters<Context["fns"]["chat"]["modelChipDraw"]>[0];
    /** Goal button (agent.goalBadgeDraw); null when the reader may not see the chat. */
    goal: Parameters<Context["fns"]["agent"]["goalBadgeDraw"]>[0] | null;
    /** Plan count or list icon (agent.planBadgeDraw); null when the reader may not see the chat. */
    plan: Parameters<Context["fns"]["agent"]["planBadgeDraw"]>[0] | null;
    /** Subagents badge (agent.teamBadgeDraw); null while nobody works. */
    team: Parameters<Context["fns"]["agent"]["teamBadgeDraw"]>[0] | null;
    /** Background-jobs badge (jobs.badgeDraw); null while nothing runs. */
    jobs: Parameters<Context["fns"]["jobs"]["badgeDraw"]>[0] | null;
    /** Context ring (chat.contextRingDraw); null before the first answer. */
    ring: Parameters<Context["fns"]["chat"]["contextRingDraw"]>[0] | null;
    /** Send or stop control (agent.statusBarDraw, its "stop" part). */
    stop: Parameters<Context["fns"]["agent"]["statusBarDraw"]>[0];
    /** Pending follow-up message queue tray (agent.queueTrayDraw). */
    queue?: Parameters<Context["fns"]["agent"]["queueTrayDraw"]>[0] | null;
    /** Prompt inject (chat.promptInject): its trigger and popover as markup, and where the trigger sits. */
    inject: {
        /** The trigger takes a line above the text (a custom inject); otherwise it is a quiet icon among the meters. */ above: boolean;
        /** The trigger, markup. */ trigger: string;
        /** The popover it opens, markup; placed after the box. */ panel: string;
    };
    /** Plugin tools right before send ($chattool_ files), each drawn by chat.renderParts. */
    tools: string[];
}): Promise<string> {
    const id = encodeURIComponent(opts.agentId);
    // Each part is a live region on the agent's topic: the stream says when the chat moved, the interval is only a
    // watchdog. The region is drawn here even when its part is empty — that is where the part appears later.
    const region = (name: string, url: string, css: string, html: string, every = 30) =>
        ctx.fns.ui.live({ id: `chat-${name}`, url, topic: `agent:${opts.agentId}`, every, swap: "innerHTML", attrs: `class="${css}"`, html });
    const queueTrayHtml = ctx.fns.ui.live({
        id: "chat-queue-tray",
        url: `/agent/${id}/queue`,
        topic: `agent:${opts.agentId}`,
        every: 30,
        swap: "innerHTML",
        attrs: 'class="w-queue-live" aria-live="polite" aria-relevant="additions removals"',
        html: opts.queue ? ctx.fns.agent.queueTrayDraw(opts.queue) : "",
    });
    const composer = await ctx.fns.ui.chatComposer({
        action: `/agent/${id}?debounceSeconds=0.1`,
        controlsHtml: region("stop-control", `/agent/${id}/statusbar?part=stop`, "w-composer-send", ctx.fns.agent.statusBarDraw(opts.stop)),
        aboveHtml: opts.inject.above ? opts.inject.trigger : "",
        statusHtml: opts.inject.above ? "" : opts.inject.trigger,
        toolsHtml: ctx.fns.chat.modelChipDraw(opts.chip),
        metersHtml: region("goal-badge", `/agent/${id}/goal-badge`, "w-composer-jobs", opts.goal ? ctx.fns.agent.goalBadgeDraw(opts.goal) : "")
            + region("plan-badge", `/agent/${id}/plan-badge`, "w-composer-jobs", opts.plan ? ctx.fns.agent.planBadgeDraw(opts.plan) : "")
            + region("team-badge", `/agent/${id}/team-badge`, "w-composer-jobs", opts.team ? ctx.fns.agent.teamBadgeDraw(opts.team) : "")
            + region("jobs-badge", `/jobs/${id}/badge`, "w-composer-jobs", opts.jobs ? ctx.fns.jobs.badgeDraw(opts.jobs) : "")
            + region("context-ring", `/chat/${id}/ring`, "w-composer-meters", opts.ring ? ctx.fns.chat.contextRingDraw(opts.ring) : "", 60)
            + (opts.tools.length ? `<span class="w-composer-meters" data-chat-tools>${opts.tools.join("")}</span>` : ""),
    });
    return `${queueTrayHtml}\n${composer}\n\n${opts.inject.panel}`;
}
