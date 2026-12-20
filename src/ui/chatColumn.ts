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
export default async function (ctx: Context, _session: Session | null, opts: {
        /** Identifier of the agent whose scoped setting is used. */ agentId: string }): Promise<string> {
    const esc = (s: any) => ctx.fns.w.escape({ text: s });
    const id = opts.agentId;

    // Entering the chat IS reading it: move the seen watermark before the page
    // ships, so the rail (which fetches itself right after load) already sees
    // zero unread — no badge lingering for a refresh cycle. The events.html
    // poll keeps moving it while the chat stays open.
    await ctx.fns.auth.markSeen({ agentId: id }).catch(() => { /* a lingering badge, not a broken page */ });
    const agent: any = await ctx.fns.agent.getLive({ id });
    if (!agent) return `<div class="p-4 text-sm text-faint">agent ${esc(id)} not found</div>`;

    const maxIdx = await ctx.fns.session.getMaxEventIdx({ id });
    const events = await ctx.fns.session.getEvents({ id, beforeIdx: maxIdx + 1, limit: 100 });

    const historyHead = events.length && Number(events[0]?.idx ?? 0) > 0
        ? `<div id="msg-head" hx-get="/agent/${encodeURIComponent(id)}/events.html?before=${Number(events[0].idx)}&limit=100" hx-trigger="load-older" hx-target="this" hx-swap="outerHTML" class="flex justify-center py-1">${ctx.fns.w.pressable({ html: ctx.fns.w.escape({ text: 'older messages' }), marks: { action: 'load-older-messages' }, attrs: { onclick: "htmx.trigger(this.parentElement, 'load-older')" }, class: 'rounded-full border border-ui-border bg-base-100 px-3 py-1 text-3xs text-faint hover:text-muted' })}</div>`
        : '';
    const activeSleepForView = ctx.fns.agent.getSleepGeneration({ sleepContext: agent.sleepContext, kind: "active" });
    const eventsHtml = activeSleepForView
        ? await ctx.fns.agent.renderSleepContextHtml({ sleepContext: agent.sleepContext!, events, agentId: id })
        : await ctx.fns.agent.renderEventsHtml({ events, agentId: id, live: true });
    // The header — avatar, name, $chatbadge_ / $chatbutton_ parts and the ⋯ panel of $chatcard_ — is chat.header.
    const view = await ctx.fns.chat.buildRenderContext({ agentId: id });
    const headerHtml = view ? await ctx.fns.chat.header({ context: view }) : '';

    const side = agent.meta?.kind === "side" ? agent.scratchpad?.side : null;
    const sidePrefill = maxIdx < 0 && events.length === 0 && side?.quote
        ? ctx.fns.agent.formatQuote({ text: String(side.quote), messageId: side.messageId ? String(side.messageId) : undefined })
        : "";

    // header names THIS agent and holds its controls, nothing more.
    return `
${headerHtml}
<div id="messages" data-agent-id="${esc(id)}" data-inherited-count="${view?.inheritedCount ?? 0}"${sidePrefill ? ` data-side-prefill="${esc(sidePrefill)}"` : ""} style="overflow-anchor:none" class="dot-grid-surface chat-dot-grid flex-1 overflow-y-auto px-3 py-3 space-y-2">${historyHead}${eventsHtml}
${agent.sleepContext?.active === true
  ? `<div id="msg-tail" hx-get="/agent/${encodeURIComponent(id)}/events.html?offset=${maxIdx + 1}&compact=1" hx-trigger="load" hx-target="this" hx-swap="outerHTML"></div>`
  : `<div id="msg-tail" hx-get="/agent/${encodeURIComponent(id)}/events.html?offset=${maxIdx + 1}" hx-trigger="load" hx-target="this" hx-swap="outerHTML"></div>`}

</div>
${await ctx.fns.chat.composer({ agentId: id })}

`;
}
