// agent.statusBarDraw places a model written by hand, with no database and no clock (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

test("the status region refreshes at the model's pace and holds its one badge, escaped; the stop part is the send button", async () => {
    const ctx = await mkDrawCtx();
    const region: string = ctx.fns.agent.statusBarDraw({ agentId: "a/1", running: true, every: 5, badge: { text: "error: <x>", tone: "danger", tip: 'said "boom"' } });
    for (const part of [
        'id="status-bar" hx-get="/agent/a%2F1/statusbar" hx-trigger="hyper-live, every 5s"', 'data-live-topic="agent:a/1"', " data-agent-running>",
        'data-tip="said &quot;boom&quot;"', '<span class="w-badge" data-tone="danger">error: &lt;x&gt;</span>',
    ]) expect(region).toContain(part);
    // An idle chat with nothing to say: the empty region, nothing else.
    expect(ctx.fns.agent.statusBarDraw({ agentId: "a1", running: false, every: 30 }))
        .toBe('<div id="status-bar" hx-get="/agent/a1/statusbar" hx-trigger="hyper-live, every 30s" hx-swap="outerHTML" hx-target="this" data-live-topic="agent:a1" class="wx-row wx-gap-s2"></div>');
    const stop: string = ctx.fns.agent.statusBarDraw({ agentId: "a/1", part: "stop", busy: true });
    for (const part of ['data-action="stop"', 'hx-post="/agent/a%2F1/stop"', 'hx-swap="none"']) expect(stop).toContain(part);
    expect(ctx.fns.agent.statusBarDraw({ agentId: "a1", part: "stop", busy: false })).toContain('type="submit"');
});

test("quiet status pill renders as a tooltip-wrapped w-badge inside #status-bar", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.agent.statusBarDraw({
        agentId: "c",
        running: true,
        every: 5,
        badge: { text: "quiet 1m", tone: "warning", tip: "running 2m · 1 tool call · last event 90s ago" },
    });
    expect(html).toContain('id="status-bar"');
    expect(html).toContain('<span class="w-tooltip" data-tip="running 2m · 1 tool call · last event 90s ago"><span class="w-badge" data-tone="warning">quiet 1m</span></span>');
});
