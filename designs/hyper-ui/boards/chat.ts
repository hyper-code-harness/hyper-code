/** The chat as Hyper itself draws it: the functions of the real chat column (ui.chatColumn), fed with literal events. */
export default async function (ctx: any, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    const agentId = "demo";
    // What a board cannot call says so in its place instead of failing the whole board.
    const tryDraw = async (name: string, draw: () => any): Promise<string> => {
        try { return String(await draw()); } catch (e: any) { return w.badge({ text: name + ": " + String(e?.message ?? e).slice(0, 90), tone: "danger" }); }
    };
    const pick = (id: string, label: string, html: string) => `<div data-widget-id="chat.${id}" data-selection-label="${label}">${html}</div>`;
    // The transcript: each event goes through agent.renderEventHtml, a run of tool calls through agent.renderToolRun
    // — the same two functions agent.renderEventsHtml uses for the live chat.
    const event = (id: string, label: string, ev: Record<string, unknown>) => tryDraw("agent.renderEventHtml", async () => pick(id, label, await ctx.fns.agent.renderEventHtml({ agentId, event: ev })));
    const ts = Date.UTC(2026, 10, 29, 10, 2);
    const transcript = [
        await event("user", "User message", { type: "user", idx: 1, ts, text: "Summarise yesterday's runs and tell me what failed." }),
        await event("thinking", "Thinking", { type: "thinking", idx: 2, text: "Count the runs, find the failed one, read its log.", seconds: 4 }),
        await tryDraw("agent.renderToolRun", async () => pick("tools", "Tool calls", await ctx.fns.agent.renderToolRun({ agentId, events: [
            { type: "tool_call", idx: 3, name: "eval", args: { code: "await ctx.fns.jobs.list({ status: 'finished' })" } },
            { type: "tool_call", idx: 4, name: "read", args: { path: "logs/run-40.log" } },
            { type: "tool_call", idx: 5, name: "bash", args: { command: "grep -c timeout logs/run-40.log" }, isError: true },
        ], elapsedMs: 8400 }))),
        await event("agent", "Agent answer", { type: "assistant", idx: 6, messageIdx: 6, ts: ts + 60_000, text: "42 runs, 41 fine.", html: "<p>42 runs, 41 fine. Run <b>#40</b> failed: the export step timed out after 3 minutes.</p><ul><li>Cause: the report grew past the size limit.</li><li>Fix: split the export by month.</li></ul>" }),
        await event("model", "Model changed", { type: "model_changed", idx: 7, ts: ts + 120_000, from: "anthropic:claude-sonnet", to: "anthropic:claude-opus" }),
        await event("stopped", "Stopped", { type: "stopped", idx: 8, ts: ts + 180_000 }),
    ].join("");
    // The header: chat.header with a literal agent.
    const header = await tryDraw("chat.header", () => ctx.fns.chat.header({ context: { agent: { id: agentId, title: "Run review", model: "anthropic:claude-opus", icon: null }, messages: [], inheritedCount: 0 } }));
    // The composer: ui.chatComposer, as ui.chatColumn calls it. Its three chips are the pure draws of the real ones
    // — chat.modelChipDraw, chat.contextRingDraw and agent.statusBarDraw (docs/draw-functions.md). Each is given
    // its model written by hand: the words chat.modelChip, chat.contextRing and agent.renderStatusBar would build
    // from the database.
    const route = "anthropic:claude-opus";
    const model = await tryDraw("chat.modelChipDraw", () => ctx.fns.chat.modelChipDraw({ agentId,
        model: { name: "Opus", route, title: "Provider, account and model · " + route, label: "Change model: " + route },
        effort: { name: "High", title: "Reasoning effort · high", label: "Change reasoning effort: high" } }));
    const ring = `<span class="w-composer-meters">${await tryDraw("chat.contextRingDraw", () => ctx.fns.chat.contextRingDraw({ agentId, value: 38, tone: "neutral", title: "Context 76k of 200k · 38% — click to compact" }))}</span>`;
    const send = `<span class="w-composer-send">${await tryDraw("agent.statusBarDraw", () => ctx.fns.agent.statusBarDraw({ agentId, part: "stop", busy: false }))}</span>`;
    const composer = await tryDraw("ui.chatComposer", () => ctx.fns.ui.chatComposer({ action: "/agent/demo", toolsHtml: model, metersHtml: ring, controlsHtml: send }));
    const column = `<div style="display:flex;flex-direction:column;border:1px solid var(--w-border);border-radius:8px;overflow:hidden">`
        + pick("header", "Chat header", header)
        + `<div id="messages" class="dot-grid-surface chat-dot-grid flex-1 px-3 py-3 space-y-2">${transcript}</div>`
        + pick("composer", "Composer", composer) + `</div>`;
    return d.board({ title: "Chat", body: w.heading({ widgetId: "chat.title", title: "Chat", meta: "Drawn by the chat's own functions with literal events" }) + column });
}
