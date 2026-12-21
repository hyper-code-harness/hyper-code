// The agent chat as ONE self-contained column (header + transcript + composer),
// rendered by the layout into the left panel — the workspace pattern: the chat
// is harness, pages on the right are product. Extracted from the old
// /agent/:id page; the long-poll (#msg-tail), statusbar poll and chat.js
// behaviors are unchanged.
/** Performs the ui.chatColumn runtime operation. */
/**
 * The agent chat as ONE self-contained column (header + transcript + composer),.
 * @param opts.agentId Target agent identifier.
 */
const INITIAL_EVENT_LIMIT = 35;
const SLEEP_CONTEXT_EVENT_LIMIT = 100;
const OLDER_PAGE_LIMIT = 50;

export default async function (ctx: Context, _session: Session | null, opts: {
        /** Identifier of the agent whose scoped setting is used. */ agentId: string }): Promise<string> {
    const esc = (s: any) => ctx.fns.w.escape({ text: s });
    const id = opts.agentId;

    // Entering the chat IS reading it: move the seen watermark before the page
    // ships, so the rail (which fetches itself right after load) already sees
    // zero unread — no badge lingering for a refresh cycle. The events.html
    // poll keeps moving it while the chat stays open. Start it in parallel with
    // the chat read so it finishes before the response without blocking the waterfall.
    const markSeen = ctx.fns.auth.markSeen({ agentId: id }).catch(() => { /* a lingering badge, not a broken page */ });
    const agent: any = await ctx.fns.agent.getLive({ id });
    if (!agent) {
        await markSeen;
        return `<div class="p-4 text-sm text-faint">agent ${esc(id)} not found</div>`;
    }

    const activeSleepForView = ctx.fns.agent.getSleepGeneration({ sleepContext: agent.sleepContext, kind: "active" });
    const [transcript, chrome] = await Promise.all([
        (async () => {
            const maxIdx = await ctx.fns.session.getMaxEventIdx({ id });
            const initialLimit = activeSleepForView ? SLEEP_CONTEXT_EVENT_LIMIT : INITIAL_EVENT_LIMIT;
            const events = await ctx.fns.session.getEvents({ id, beforeIdx: maxIdx + 1, limit: initialLimit });
            const historyHead = events.length && Number(events[0]?.idx ?? 0) > 0
                ? `<div id="msg-head" hx-get="/agent/${encodeURIComponent(id)}/events.html?before=${Number(events[0].idx)}&limit=${OLDER_PAGE_LIMIT}" hx-trigger="load-older" hx-target="this" hx-swap="outerHTML" class="flex justify-center py-1">${ctx.fns.w.pressable({ html: ctx.fns.w.escape({ text: 'older messages' }), marks: { action: 'load-older-messages' }, attrs: { onclick: "htmx.trigger(this.parentElement, 'load-older')" }, class: 'rounded-full border border-ui-border bg-base-100 px-3 py-1 text-3xs text-faint hover:text-muted' })}</div>`
                : '';
            const eventsHtml = activeSleepForView
                ? await ctx.fns.agent.renderSleepContextHtml({ sleepContext: agent.sleepContext!, events, agentId: id })
                : await ctx.fns.agent.renderEventsHtml({ events, agentId: id, live: true });
            return { maxIdx, historyHead, eventsHtml };
        })(),
        (async () => {
            // The header — avatar, name, $chatbadge_ / $chatbutton_ parts and the ⋯ panel of $chatcard_ — is chat.header.
            const view = await ctx.fns.chat.buildRenderContext({ agentId: id });
            const [headerHtml, composerHtml] = await Promise.all([
                view ? ctx.fns.chat.header({ context: view }) : Promise.resolve(''),
                ctx.fns.chat.composer({ agentId: id, context: view }),
            ]);
            return { view, headerHtml, composerHtml };
        })(),
        markSeen,
    ]);

    // header names THIS agent and holds its controls, nothing more.
    return `
${chrome.headerHtml}
<div id="messages" data-agent-id="${esc(id)}" data-inherited-count="${chrome.view?.inheritedCount ?? 0}" style="overflow-anchor:none" class="dot-grid-surface chat-dot-grid flex-1 overflow-y-auto px-3 py-3 space-y-2">${transcript.historyHead}${transcript.eventsHtml}
${agent.sleepContext?.active === true
  ? `<div id="msg-tail" hx-get="/agent/${encodeURIComponent(id)}/events.html?offset=${transcript.maxIdx + 1}&compact=1" hx-trigger="load" hx-target="this" hx-swap="outerHTML"></div>`
  : `<div id="msg-tail" hx-get="/agent/${encodeURIComponent(id)}/events.html?offset=${transcript.maxIdx + 1}" hx-trigger="load" hx-target="this" hx-swap="outerHTML"></div>`}

</div>
${chrome.composerHtml}

`;
}
