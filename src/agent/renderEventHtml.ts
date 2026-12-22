function esc(s: any): string {
    return String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[ch]!));
}

// The right-click menu of a chat message (w.menu items): copy its text, delete it, delete from it on.
// Plugin message actions ($messageaction_*) sit between Copy and the delete group.
function messageActions(ctx: Context, idx: any, agentId: string, role: 'agent' | 'user'): Array<"-" | { label: string; icon?: string; action?: types.w.Action; danger?: boolean }> {
    const items: Array<"-" | { label: string; icon?: string; action?: types.w.Action; danger?: boolean }> = [{ label: 'Copy text', icon: 'copy', action: { action: 'copy-text' } }];
    if (!agentId) return items;
    const plugged = typeof (ctx.fns as any).chat?.listActions === 'function' ? ctx.fns.chat.listActions({ kind: 'messageaction', role }) : [];
    for (const a of plugged) items.push({ label: a.label, icon: a.icon, action: { post: '/chat/action', swap: 'none', vals: { kind: 'messageaction', id: a.id, agentId, messageIdx: String(idx) } } });
    const url = '/agent/' + encodeURIComponent(agentId) + '/messages/delete';
    const del = (mode: 'one' | 'from', confirm: string) => ({ post: url, swap: 'none' as const, vals: { idx: String(idx), mode }, confirm });
    return [...items, '-',
        { label: 'Delete message', icon: 'trash', danger: true, action: del('one', 'delete this message?') },
        { label: 'Delete from here', icon: 'arrow-line-down', danger: true, action: del('from', 'delete this and everything after?') }];
}

/** Render event html for the runtime.  * @param opts.event Agent event to render.
 * @param opts.agentId Target agent identifier.
*/
export default async function (ctx: Context, _session: Session | null, opts: {
        /** Event to persist or render. */
event: any;
        /** Agent id used by the operation. */
agentId?: string;
        /** The agent's render session (agent.renderSession), resolved once per page by the caller. */
renderSession?: Session }): Promise<string> {

// @mentions of known people become chips; a renderer without the mentions module keeps the plain text.
async function mentionChips(ctx: Context, html: string, tone: 'dark' | 'light'): Promise<string> {
    const highlight = (ctx.fns as any).mentions?.highlight;
    return highlight ? await highlight({ html, tone }).catch(() => html) : html;
}
    const ev = opts.event;
    const agentId = String(opts.agentId ?? ev?.agentId ?? '');
    if (!ev || typeof ev !== "object") return "";
    const ts = Number(ev.ts) || undefined;
    // Lifecycle events (plan, goal, wake, delegation, compaction…) are quiet lines in the conversation
    // (w.eventNote), not cards: a tone on the icon, a short badge, the body under the line, details folded.
    type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'error';
    const wTone = (tone?: Tone): types.w.Tone => tone === 'error' ? 'danger' : (tone ?? 'neutral');
    const eventCard = (card: { title: string; icon?: string; tone?: Tone; badge?: string; body?: string; details?: string; href?: string }) =>
        ctx.fns.w.eventNote({ text: card.title, icon: card.icon, tone: wTone(card.tone), badge: card.badge, body: card.body, details: card.details, href: card.href, ts });
    // The badge is its label; the note draws it in the note's tone.
    const badge = (label: string, _tone?: Tone) => label;
    // Atoms for the parts inside a note: a literal line, a paragraph, a JSON dump.
    const literal = (text: string) => ctx.fns.w.box({ body: esc(text), mix: { mono: true, text: 'small' } });
    const para = (html: string, mix: types.w.Mixin = {}) => ctx.fns.w.box({ body: html, mix: [{ padY: 's1' }, mix] });
    const dump = (text: string) => ctx.fns.w.code({ code: text, lang: 'json' });

    if (ev.excludedFromLlm) {
        // Collapsed out of the LLM's view after a successful correction — the audit stays visible, dimmed.
        const inner: string = await (ctx as any).fns.agent.renderEventHtml({ event: { ...ev, excludedFromLlm: false }, agentId, renderSession: opts.renderSession });
        return ctx.fns.w.dim({ body: inner, label: 'outside context' });
    }

    if (ev.type === "user") {
        const idx = ev.messageIdx ?? ev.idx ?? 0;
        const id = 'm-' + idx;
        const actions = messageActions(ctx, idx, agentId, 'user');
        // Another agent speaking in this chat under its own name (agent.message): an incoming message
        // with the sender's face and name/link, hop counter and the owner it acts for.
        if (ev.agentMessage || String(ev.actor ?? '').startsWith('agent:')) {
            const am = ev.agentMessage ?? {};
            const fromId = String(am.from ?? String(ev.actor ?? '').slice(6));
            const sender = (ctx as any).fns.auth?.author ? await (ctx as any).fns.auth.author({ userId: 'agent:' + fromId }).catch(() => null) : null;
            const name = sender?.name ?? ('agent ' + fromId);
            const body = String(am.body ?? ev.text ?? '');
            const ownerName = am.onBehalfOf ? await (ctx as any).fns.auth?.getUser?.({ id: String(am.onBehalfOf) }).then((u: any) => u?.name ?? null).catch(() => null) : null;
            const meta = ['agent', am.hop ? 'hop ' + am.hop : '', ownerName ? 'for ' + ownerName : ''].filter(Boolean).join(' · ');
            const href = '/agent/' + encodeURIComponent(fromId);
            // The sender's face: its icon and model are read here — w.avatar reads nothing (a sender nobody knows any
            // more, or no database, is a robot).
            const brief = (ctx as any).fns.agent?.brief;
            const face = brief ? await brief({ id: fromId }).catch(() => null) : null;
            const avatar = '<a href="' + esc(href) + '" title="' + esc(name) + '" data-author="agent:' + esc(fromId) + '">' + ctx.fns.w.avatar({ agent: face ? { icon: face.icon, model: face.model } : {}, name, size: 32 }) + '</a>';
            return ctx.fns.w.message({ role: 'peer', id, author: name, authorHref: href, meta, avatar, html: esc(body), ts, actions, marks: { 'agent-message': fromId } });
        }
        // Function RAG for this turn: the gate's state and one dot per injected function, the details on hover.
        const rag = ev.functionRag;
        let trail = '';
        if (rag) {
            const fns = Array.isArray(rag.functions) ? rag.functions : [];
            const names = fns.map((item: any) => String(typeof item === "string" ? item : item?.name ?? "")).filter(Boolean);
            const gate = String(rag.gate ?? "off");
            const retrieved = Number(rag.retrieved ?? 0);
            const scores = fns.filter((fn: any) => typeof fn !== 'string').map((fn: any) => `${fn.name}: RRF ${fn.score ?? 'n/a'} · BM25 ${fn.bm25 ?? 'n/a'} · cosine ${fn.similarity ?? 'n/a'} · rerank ${fn.jev ?? 'n/a'}`).join(' · ');
            const gateTip = `gate ${gate}` + (rag.needsTool == null ? '' : ` · heuristic score ${Number(rag.needsTool).toFixed(2)}`)
                + (gate === 'error' ? ' · classification failed; retrieval allowed' : gate === 'closed' ? ' · no retrieval, nothing injected' : ` · retrieved ${retrieved}`);
            const gateState = gate === 'closed' ? 'idle' : gate === 'error' ? 'error' : gate === 'off' ? 'idle' : 'warning';
            const injected = String(rag.injected ?? names.join(', '));
            const ragTip = `Function RAG: retrieved ${retrieved} · kept ${names.length} · rerank ${rag.rerankStatus ?? (rag.reranked === true ? 'ok' : 'off')}${scores ? ' · ' + scores : ''}${injected ? ' · ' + injected : ''}`;
            trail = ctx.fns.w.tooltip({ label: gateTip, html: ctx.fns.w.dot({ state: gateState }) })
                + ctx.fns.w.tooltip({ label: ragTip, html: names.length ? names.map(() => ctx.fns.w.dot({ state: rag.reranked === true ? 'done' : 'unread' })).join('') : ctx.fns.w.badge({ text: 0 }) });
        }
        const attachments = (Array.isArray(ev.attachments) ? ev.attachments : []).map((item: any) => ({
            url: '/attachments/' + encodeURIComponent(agentId) + '/' + encodeURIComponent(String(item.id)),
            name: String(item.fileName ?? 'file'),
            image: String(item.mimeType).startsWith('image/'),
        }));
        // Messenger-style author (only when several people share the chat): name inside the bubble, face beside it.
        const author = (ctx as any).fns.auth?.author ? await (ctx as any).fns.auth.author({ userId: ev.actor ?? null }).catch(() => null) : null;
        const avatar = author ? '<span data-author="' + esc(author.id) + '">' + await ctx.fns.w.avatar({ name: author.name, src: author.picture || undefined, size: 24 }) + '</span>' : undefined;
        // What the message is about (agent.submitMessage caption), e.g. the design element a canvas form was opened on.
        return ctx.fns.w.message({ role: 'user', id, author: author?.name, avatar, html: ev.text ? await mentionChips(ctx, esc(ev.text), 'dark') : '', ts, trail, attachments, actions, caption: ev.caption || undefined, captionTitle: ev.captionTitle || undefined });
    }

    // A side question asked with /btw (plugins/side): the question and the answer of a hidden, archived fork.
    // An event only — the main agent never sees it; "Continue in chat" or "Send to agent" bring it in on purpose.
    if (ev.type === "btw") {
        const sideId = String(ev.sideId ?? '');
        const status = String(ev.status ?? 'pending');
        const quote = ev.quote ? '<blockquote>' + esc(String(ev.quote)).replace(/\n/g, '<br>') + '</blockquote>' : '';
        const question = '<p><strong>' + esc(String(ev.question ?? '')) + '</strong></p>';
        const answer = status === 'done'
            ? await ctx.fns.agent.answerHtml({ event: { type: 'assistant', text: String(ev.answer ?? '') }, agentId: sideId, renderSession: opts.renderSession, interactive: false })
            : status === 'error' ? para(esc('Could not answer: ' + String(ev.error ?? 'unknown error'))) : para(esc('Thinking…'));
        const buttons = status === 'done' && sideId ? ctx.fns.w.box({ mix: { layout: 'row', gap: 's1' }, body:
            ctx.fns.w.button({ label: 'Continue in chat', icon: 'arrow-bend-up-right', size: 'sm', tone: 'ghost', action: { post: '/side/continue', vals: { sideId }, swap: 'none' }, marks: { action: 'btw-continue' } })
            + ctx.fns.w.button({ label: 'Send to agent', icon: 'paper-plane-tilt', size: 'sm', tone: 'ghost', action: { post: '/side/send', vals: { sideId }, swap: 'none' }, marks: { action: 'btw-send' } }) }) : '';
        const avatar = '<i class="ph ph-chat-circle-dots" aria-hidden="true"></i>';
        const card = ctx.fns.w.message({ role: 'peer', id: 'btw-' + (sideId || String(ev.idx ?? '')), author: 'btw', avatar, meta: status === 'done' ? 'aside · not in the agent\'s context' : status, html: quote + question + answer + buttons, ts, marks: { btw: sideId } });
        // While the fork thinks, the card is a live region of its own (topic btw:<sideId>, refreshed by side.answer):
        // only this card is fetched again when the answer lands, the rest of the feed and its scroll stay put.
        return status === 'pending' && sideId && agentId && Number.isInteger(Number(ev.idx))
            ? ctx.fns.ui.live({ id: 'btw-live-' + sideId, url: '/side/block?agentId=' + encodeURIComponent(agentId) + '&idx=' + Number(ev.idx), topic: 'btw:' + sideId, every: 10, html: card })
            : card;
    }

    if (ev.type === "assistant") {
        const idx = ev.messageIdx ?? ev.idx ?? 0;
        // A quiet mark that the person's status line was applied to this answer.
        const statusLine = ev.instructionIndicators?.statusLine;
        const trail = statusLine ? ctx.fns.w.tooltip({ label: 'Status line: ' + String(statusLine), html: `<span aria-label="status line applied">${ctx.fns.w.dot({ state: 'idle' })}</span>` }) : '';
        // The one path web and mobile share: Markdown rendered now with the agent's session, snapshot blocks shown
        // from what the answer stored, a respondHtml answer as its own HTML — all sanitized.
        const safe = await ctx.fns.agent.answerHtml({ event: ev, agentId, renderSession: opts.renderSession, interactive: !!agentId });
        return ctx.fns.w.message({ role: 'agent', id: 'm-' + idx, html: await mentionChips(ctx, safe, 'light'), ts, trail, actions: messageActions(ctx, idx, agentId, 'agent') });
    }
    if (ev.type === "thinking") {
        return ctx.fns.w.thinking({ text: String(ev.text ?? ''), seconds: Number(ev.seconds ?? ev.durationSec) || undefined });
    }

    if (ev.type === "tool_call") {
        // Alone, a call is a one-cell row; the transcript draws runs of calls as one row (agent.renderEventsHtml).
        return ctx.fns.agent.renderToolRun({ agentId, events: [ev] });
    }

    // "Message received; here is what is blocking it." This card is a permanent
    // transcript entry; the ticking card above the composer is live. Both can
    // appear at once: one records history, the other shows the current state.
    if (ev.type === "tool_busy") {
        const secs = Number(ev.elapsedSec ?? 0);
        const mins = Math.floor(secs / 60);
        const been = mins >= 1 ? `${mins} min` : `${secs} s`;
        const limit = Number(ev.timeoutMs) > 0 ? ` of a ${Math.round(Number(ev.timeoutMs) / 60000)} min limit` : '';
        const stop = ev.runId && agentId
            ? para(ctx.fns.w.button({ label: `Stop ${String(ev.name ?? 'tool')}`, size: "sm", action: { post: `/agent/${encodeURIComponent(agentId)}/tool/${encodeURIComponent(String(ev.runId))}/abort`, swap: 'none' }, marks: { action: 'abort-tool-call' }, title: 'Stop only this call — the agent will continue and read your message' }))
            : '';
        return eventCard({
            title: `Message received: ${String(ev.name ?? 'tool')} had been running for ${been}${limit}`,
            icon: 'hourglass-high',
            tone: 'warning',
            body: literal(String(ev.subject ?? ''))
                + para('Message received and queued — the agent will read it when the call finishes.') + stop,
        });
    }

    if (ev.type === "tool_aborted") {
        return eventCard({
            title: `Call ${String(ev.name ?? 'tool')} stopped by the user`,
            icon: 'hand-palm',
            tone: 'warning',
            badge: badge(`${Number(ev.elapsedSec ?? 0)}s`, 'warning'),
            body: literal(String(ev.subject ?? '')),
        });
    }

    if (ev.type === "input") {
        // A chat input (input.request): the card renders the row's CURRENT state,
        // so the same event shows the live form first and the answer later.
        return (ctx as any).fns.input?.card ? await (ctx as any).fns.input.card({ id: String(ev.inputId ?? '') }) : '';
    }

    if (ev.type === "canvas_ping") {
        // A canvas tab's page called hyper.ping: it woke the agent with this.
        const data = ev.data === undefined ? "" : JSON.stringify(ev.data, null, 2);
        return eventCard({ title: `Canvas: ${String(ev.title ?? "tab")}`, icon: 'square-half', tone: 'info', body: esc(String(ev.text ?? "")), details: data ? await dump(data) : undefined });
    }

    if (ev.type === "canvas_shown") {
        // The agent opened a canvas tab: a chip with its title. On the agent page a click brings the tab back
        // (canvas.js, data-canvas-reopen — reopens a closed tab, opens the canvas); elsewhere a tab with an
        // address is a plain link to it.
        const kinds = ((ctx.state as any).canvas?.kinds ?? {}) as Record<string, types.canvas.Registered>;
        const address = typeof ev.address === "string" && ev.address.startsWith("/rpc/") ? ev.address : undefined;
        const chip = ctx.fns.w.button({
            label: String(ev.title ?? "Canvas tab"),
            icon: kinds[String(ev.kind ?? "")]?.icon ?? "square-half",
            size: "sm",
            tone: "ghost",
            title: "Show on the canvas",
            ...(address ? { action: { href: address } } : {}),
            attrs: { "data-canvas-reopen": Number(ev.itemId) || null },
        });
        return ctx.fns.w.box({ body: chip, mix: { padY: 's1' } });
    }

    if (ev.type === "skill_invocation") {
        return eventCard({ title: `Skill ${String(ev.skill ?? ev.typed ?? "")}`, icon: 'book-open-text', tone: 'info', badge: badge('/' + String(ev.typed ?? ev.skill ?? '')) });
    }

    // The agent (session.pausePlan) or the reminder limit stopped the plan: who, why, and what is left.
    if (ev.type === "plan_paused") {
        const remaining: any[] = Array.isArray(ev.remaining) ? ev.remaining : [];
        const steps = remaining.length
            ? para(esc("Remaining: " + remaining.map((task: any) => String(task?.title || task?.id || "")).filter(Boolean).join(" · ")), { text: 'small', ink: 'faint' })
            : "";
        return eventCard({
            title: ev.by === "limit" ? 'Plan paused: reminders ignored' : 'The agent paused the plan',
            icon: 'pause-circle', tone: 'warning',
            badge: ev.taskTitle || ev.taskId ? badge(String(ev.taskTitle || ev.taskId), 'warning') : undefined,
            body: para(esc(ev.reason ?? "")) + steps + para(esc("Send a message or press Continue in the plan to resume."), { text: 'small', ink: 'faint' }),
        });
    }

    if (ev.type === "stall_stopped") {
        const seconds = Math.round(Number(ev.heldMs ?? 0) / 1000);
        return eventCard({
            title: `Stopped ${ev.tool ?? 'a tool call'}: it held Hyper for ${seconds} s`,
            icon: 'hand-palm', tone: 'warning',
            body: para(esc("While it ran, the server answered nobody. Its code stops at the next ctx.fns call; a pure loop or a synchronous call needs eval with background: true.")),
        });
    }

    if (ev.type === "stall_quarantine") {
        const what = Array.isArray(ev.suspects) && ev.suspects.length ? ev.suspects.join(", ") : "code";
        return eventCard({
            title: `Hyper was restarted after hanging ${Number(ev.minutes ?? 0)} min`,
            icon: 'warning-octagon', tone: 'warning',
            body: para(esc(`This agent was running ${what} when the server stopped answering. It may be the cause, so it waits for you instead of going on. Send a message or press Continue in the plan to resume.`)),
        });
    }

    if (ev.type === "plan_task_skipped") {
        return eventCard({ title: 'Plan task skipped', icon: 'minus-circle', tone: 'info', body: ctx.fns.w.box({ body: esc(ev.taskTitle ?? ev.taskId ?? "Task"), mix: { weight: 'strong' } }) + para(esc(ev.reason ?? "")) });
    }

    if (ev.type === "plan_activation") {
        return eventCard({ title: 'Plan task injected', icon: 'list-checks', tone: 'info', body: ctx.fns.w.box({ body: esc(ev.title ?? ev.taskId ?? "Task"), mix: { weight: 'strong' } }) + (ev.instructions ? para(esc(ev.instructions)) : "") });
    }


    if (ev.type === "attachment_event") {
        const source = String(ev.source ?? "external");
        const payload = ev.payload && typeof ev.payload === "object" ? ev.payload : {};
        const isTelegram = source === "telegram";
        const chat = String(payload.chatTitle ?? payload.chatId ?? source);
        const sender = String(payload.senderName ?? payload.senderId ?? "");
        const text = String(payload.text ?? payload.summary ?? "");
        const title = isTelegram ? `${chat} · new message` : `${source} · ${String(ev.eventType ?? "new event")}`;
        const body = (sender ? ctx.fns.w.box({ body: esc(sender), mix: { text: 'small', weight: 'strong' } }) : "") + para(esc(text));
        const details = await dump(JSON.stringify(payload, null, 2));
        return eventCard({ title, icon: isTelegram ? "telegram-logo" : "broadcast", tone: "info", badge: badge(source, "info"), body, details });
    }


    if (ev.type === "wake_up") {
        const watched = !!ev.watchId;
        const ready = ev.watchStatus === "ready";
        const title = watched ? (ready ? "Condition met" : "Condition timed out") : "Scheduled wake-up";
        const icon = watched ? (ready ? "ph-check-circle" : "ph-timer") : "ph-alarm";
        const result = ev.result == null ? "" : JSON.stringify(ev.result, null, 2);
        return eventCard({ title, icon: icon.replace(/^ph-/, ''), tone: ready || !watched ? 'info' : 'warning', badge: watched ? badge('watch', ready ? 'success' : 'warning') : undefined, body: esc(ev.reason ?? ev.summary ?? ""), details: result ? await dump(result) : undefined });
    }


    if (ev.type === "parked") {
        // The quota is spent, not the agent broken. Say when it resumes and by
        // whose doing — otherwise a silent agent reads as a hang.
        const account = ev.account && ev.account !== "default" ? `/${ev.account}` : "";
        const resetsAt = Number(ev.resetsAt ?? ev.wakeAt ?? 0);
        const when = resetsAt ? new Date(resetsAt).toLocaleString() : "time unknown";
        return eventCard({
            title: "Parked — subscription limit",
            icon: "pause-circle",
            tone: "warning",
            badge: badge(`${ev.provider ?? "provider"}${account}`, "warning"),
            body: `${esc(ev.message ?? "Quota exhausted.")}${para(`I will wake automatically at ${esc(when)} and continue. To resume sooner, switch models or accounts.`, { ink: 'faint' })}`,
        });
    }

    if (ev.type === "unparked") {
        const why = ev.reason === "wake" ? "quota restored" : ev.reason === "model-switch" ? "model changed" : "cleared manually";
        return eventCard({
            title: "Unparked",
            icon: "play-circle",
            tone: "info",
            body: `${esc(why)}${ev.resumed ? " — resuming unfinished work" : ""}`,
        });
    }

    if (ev.type === "model_changed") {
        return eventCard({
            title: "Model changed",
            icon: "swap",
            tone: "info",
            body: literal(`${ev.from ?? "?"} → ${ev.to ?? "?"}`),
        });
    }

    if (ev.type === "self_compaction_changed") {
        return eventCard({
            title: `Self-compaction ${ev.enabled ? "on" : "off"}`,
            icon: "swap",
            tone: "info",
            body: esc(ev.override === null ? "follows the global default" : "set for this chat"),
        });
    }

    if (ev.type === "goal_activation") {
        return eventCard({ title: `Goal enabled · ${Number(ev.iterations ?? 3)} iterations`, icon: 'target', tone: 'info', body: esc(ev.text ?? '') });
    }


    if (ev.type === "goal_check") {
        const status = String(ev.status ?? "unclear");
        const achieved = status === "achieved";
        const limited = status === "limit_reached";
        const tone = achieved ? 'success' : limited ? 'error' : status === 'continue' ? 'info' : 'warning';
        const icon = achieved ? "ph-check-circle" : limited ? "ph-stop-circle" : status === "continue" ? "ph-target" : "ph-warning-circle";
        const count = ev.maxIterations ? ` · ${Number(ev.iteration ?? 0)}/${Number(ev.maxIterations)}` : "";
        return eventCard({ title: `Goal check: ${status}${count}`, icon: icon.replace(/^ph-/, ''), tone, badge: badge(status, tone), body: esc(ev.reason ?? '') + (ev.nextStep ? para('Next: ' + esc(ev.nextStep)) : '') });
    }


    if (ev.type === "attempt") {
        // A protocol-invalid candidate that was repaired before commit — never
        // part of the LLM transcript; kept for the audit trail.
        return ctx.fns.w.dim({ body: eventCard({ title: 'Invalid attempt · repaired before commit', icon: 'wrench', tone: 'warning', badge: badge('audit', 'warning'), body: esc(String(ev.error ?? '').slice(0, 160)), details: await ctx.fns.w.code({ code: String(ev.text ?? '') }) }) });
    }

    if (ev.type === "team_update") {
        const title = ev.taskTitle ? `Agent ${ev.memberId} · ${ev.taskTitle}` : `Agent ${ev.memberId} · ${ev.event}`;
        return eventCard({ title, icon: 'users-three', tone: ev.event === 'failed' || ev.event === 'blocked' ? 'error' : ev.event === 'completed' ? 'success' : 'info', badge: badge(String(ev.event ?? 'update'), ev.event === 'failed' || ev.event === 'blocked' ? 'error' : ev.event === 'completed' ? 'success' : 'info'), href: '/agent/' + encodeURIComponent(String(ev.memberId ?? '')), body: esc(ev.summary ?? '') });
    }


    if (ev.type === "compaction_start") {
        // A quiet divider in the conversation, not a card: the work itself is shown when it completes.
        return ctx.fns.w.divider({ label: `Compacting context · v${Number(ev.revision ?? 0)}…`, icon: 'arrows-in-line-vertical' });
    }
    if (ev.type === "cleanup") {
        const kt = (n: any) => n == null ? "?" : `${Math.round(Number(n) / 1000)}K`;
        const folds = (ev.folds ?? []).map((f: any) => `#${f[0]}–#${f[1]}`).join(", ");
        // Folds run through eval, so this line is the chip of a cleanup; "kept everything" is noise.
        if (ev.status === "nothing") return "";
        const what = ev.status === "applied" ? `folded ${folds}` : ev.status === "undone" ? "undone" : String(ev.status ?? "");
        const open = `<button type="button" class="link text-2xs" hx-popup="chat.cleanupPopup" hx-popup-params='${esc(JSON.stringify({ agentId: String(ev.agentId ?? (ev as any).agent_id ?? ""), cleanupId: Number(ev.cleanupId) }))}'>details</button>`;
        return eventCard({ title: `🧹 cleanup cl-${esc(ev.cleanupId)} · ${esc(what)}${ev.status === "applied" && ev.saved ? ` · −${kt(ev.saved)}` : ""}`, icon: "broom", tone: "neutral", body: open });
    }

    if (ev.type === "compaction_completed") {
        const before = Math.round(Number(ev.tokensBefore ?? 0) / 1000);
        const after = Math.round(Number(ev.tokensAfter ?? 0) / 1000);
        return eventCard({ title: `Context compacted · ${before}k → ${after}k`, icon: 'arrows-in-line-vertical', tone: 'success', badge: badge(`${Number(ev.keptMessages ?? 0)} kept`, 'success'), details: para(esc(ev.summary ?? '')) });
    }
    if (ev.type === "compaction_failed") {
        return eventCard({ title: 'Context compaction failed', icon: 'warning-circle', tone: 'error', body: `Context unchanged · ${esc(ev.error ?? '')}` });
    }


    if (ev.type === "error") {
        // Errors surface as a toast (session.appendErrorEvent notifies) and in
        // the status bar; the row stays in the events table for the audit.
        // Keeping a red slab in the transcript on top of that was three copies
        // of the same bad news, and the only one that could not be dismissed.
        return '';
    }

    if (ev.type === "stopped") {
        return ctx.fns.w.eventNote({ text: 'stopped by user', icon: 'stop-circle', ts });
    }

    if (ev.type === "job") {
        return '';
    }

    if (ev.type === "turn") {
        // Data for the tool rows (renderEventsHtml takes their time from it); nothing of its own on screen.
        return '';
    }

    return '';
}
