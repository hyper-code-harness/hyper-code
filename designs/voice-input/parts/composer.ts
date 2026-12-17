/** The real chat composer (ui.chatComposer) with a mic button before send; state decides the mic and the text. */
export default async function (ctx: any, _d: any, s: { state: "idle" | "recording" | "draft"; text?: string; partial?: string; above?: string }): Promise<string> {
    const w = ctx.fns.w;
    const agentId = "demo";
    const route = "anthropic:claude-opus";
    const model = await ctx.fns.chat.modelChipDraw({ agentId,
        model: { name: "Opus", route, title: route, label: "Change model" },
        effort: { name: "High", title: "effort high", label: "Change effort" } });
    const ring = await ctx.fns.chat.contextRingDraw({ agentId, value: 38, tone: "neutral", title: "Context 38%" });
    const rec = s.state === "recording";
    // Rest: a grey mic. Recording: a red circle with level bars that jump with the voice (static heights here).
    const bars = [6, 12, 9, 14].map(h => `<span style="display:block;width:2px;height:${h}px;border-radius:1px;background:#fff"></span>`).join("");
    const mic = `<button type="button" data-widget-id="voice.mic.${s.state}" data-selection-label="Микрофон"
        title="${rec ? "Стоп (Ctrl+M) · Esc — отмена" : "Говорить (Ctrl+M)"}"
        style="display:inline-flex;align-items:center;justify-content:center;gap:2px;width:var(--w-control-sm);height:var(--w-control-sm);flex:none;border-radius:var(--w-radius-round);border:0;
        background:${rec ? "#ef4444" : "transparent"};color:var(--w-muted,#888)">
        ${rec ? bars : `<i class="ph ph-microphone" style="font-size:18px"></i>`}</button>`;
    const send = `<span class="w-composer-send">${ctx.fns.agent.statusBarDraw({ agentId, part: "stop", busy: false })}</span>`;
    let html = await ctx.fns.ui.chatComposer({ action: "/agent/demo", aboveHtml: s.above ?? "", toolsHtml: model,
        metersHtml: `<span class="w-composer-meters">${ring}</span>${mic}`, controlsHtml: send });
    // Put the text (black) and the live partial (grey) into the field.
    const body = `${s.text ?? ""}${s.partial ? `<span style=\"color:#9ca3af\">${s.text ? " " : ""}${s.partial}▍</span>` : ""}`;
    if (body) html = html.replace(/<textarea[^>]*>[^<]*<\/textarea>/, `<div data-widget-id="voice.text.${s.state}" data-selection-label="Текст в поле" style="padding:8px 12px;min-height:40px;font-size:14px;line-height:20px">${body}</div>`);
    return html;
}
