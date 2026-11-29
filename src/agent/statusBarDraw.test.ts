// agent.statusBarDraw places the model of a chat's run status, written by hand, with no database and no clock
// (docs/draw-functions.md). What is said and when is agent.renderStatusBar's, checked in renderStatusBar.test.ts.
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

test("the status region re-fetches itself at the model's pace and holds the model's one badge, or nothing", async () => {
    const ctx = await mkDrawCtx();
    const idle: string = ctx.fns.agent.statusBarDraw({ agentId: "a1", running: false, every: 30 });
    expect(idle).toBe('<div id="status-bar" hx-get="/agent/a1/statusbar" hx-trigger="hyper-live, every 30s" hx-swap="outerHTML" hx-target="this" data-live-topic="agent:a1" class="wx-row wx-gap-s2"></div>');
    const quiet: string = ctx.fns.agent.statusBarDraw({ agentId: "a/1", running: true, every: 5, badge: { text: "quiet 1m", tone: "warning", tip: "running 3m · 3 tool calls · last event 90s ago" } });
    expect(quiet).toContain('hx-get="/agent/a%2F1/statusbar"');
    expect(quiet).toContain('hx-trigger="hyper-live, every 5s"');
    expect(quiet).toContain('data-live-topic="agent:a/1"');
    // The chat header turns its icon ring while the run lasts.
    expect(quiet).toContain(" data-agent-running>");
    expect(quiet).toContain('<span class="w-tooltip" data-tip="running 3m · 3 tool calls · last event 90s ago"><span class="w-badge" data-tone="warning">quiet 1m</span></span>');
    // Only the kit's own classes: no markup of its own.
    expect(quiet.replace(/class="(w-|wx-)[^"]*"/g, "")).not.toContain("class=");
    const error: string = ctx.fns.agent.statusBarDraw({ agentId: "a1", running: false, every: 30, badge: { text: "error: boom <x>", tone: "danger", tip: "boom <x> — send a message to retry" } });
    expect(error).toContain('class="w-badge" data-tone="danger">error: boom &lt;x&gt;');
    expect(error).toContain('data-tip="boom &lt;x&gt; — send a message to retry"');
    expect(error).not.toContain("data-agent-running");
});

test("the stop part is the send button: a stop control while busy, the plain send button otherwise", async () => {
    const ctx = await mkDrawCtx();
    const busy: string = ctx.fns.agent.statusBarDraw({ agentId: "a/1", part: "stop", busy: true });
    expect(busy).toContain('data-action="stop" data-entity="agent" data-id="a/1"');
    expect(busy).toContain('hx-post="/agent/a%2F1/stop"');
    expect(busy).toContain('hx-swap="none"');
    expect(busy).not.toContain('id="status-bar"');
    const idle: string = ctx.fns.agent.statusBarDraw({ agentId: "a1", part: "stop", busy: false });
    expect(idle).toContain('type="submit"');
    expect(idle).not.toContain("hx-post");
});
