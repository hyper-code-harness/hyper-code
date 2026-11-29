// agent.statusBarDraw draws the run status of a chat from literal values and a given clock, with no database
// (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx, mkTestCtx } from "../_testCtx.entry";

const now = Date.UTC(2026, 10, 29, 10, 0, 0);
const seen = (html: string) => ({
    badge: /class="w-badge" data-tone="(\w+)">([^<]*)</.exec(html)?.slice(1, 3).join(":") ?? null,
    tip: /data-tip="([^"]*)"/.exec(html)?.[1] ?? null,
    every: /every (\d+)s/.exec(html)?.[1],
    running: html.includes("data-agent-running"),
});

test("an idle chat and a normal run say nothing: an empty live region, refreshed rarely when idle and often while running", async () => {
    const ctx = await mkDrawCtx();
    const idle: string = ctx.fns.agent.statusBarDraw({ agentId: "a1", now });
    expect(seen(idle)).toEqual({ badge: null, tip: null, every: "30", running: false });
    expect(idle).toContain('id="status-bar" hx-get="/agent/a1/statusbar"');
    expect(idle).toContain('data-live-topic="agent:a1"');
    const run: string = ctx.fns.agent.statusBarDraw({ agentId: "a1", now, runState: "running", runStartedAt: now - 12_000, lastEventAt: now - 3_000, toolCalls: 2 });
    expect(seen(run)).toEqual({ badge: null, tip: null, every: "5", running: true });
    // Exactly a minute without an event is not yet "quiet".
    expect(seen(ctx.fns.agent.statusBarDraw({ agentId: "a1", now, runState: "running", runStartedAt: now - 90_000, lastEventAt: now - 60_000 })).badge).toBeNull();
});

test("a run with no event for over a minute is quiet, and the tooltip gives the numbers", async () => {
    const ctx = await mkDrawCtx();
    const draw = (o: Record<string, unknown>) => seen(ctx.fns.agent.statusBarDraw({ agentId: "a1", now, runState: "running", ...o }));
    expect(draw({ runStartedAt: now - 200_000, lastEventAt: now - 90_000, toolCalls: 3 }))
        .toEqual({ badge: "warning:quiet 1m", tip: "running 3m · 3 tool calls · last event 90s ago", every: "5", running: true });
    expect(draw({ runStartedAt: now - 2 * 3600_000 - 5 * 60_000, lastEventAt: now - 61_000, toolCalls: 1 }))
        .toEqual({ badge: "warning:quiet 1m", tip: "running 2h 5m · 1 tool call · last event 61s ago", every: "5", running: true });
    // No event at all yet: nothing to call quiet.
    expect(draw({ runStartedAt: now - 500_000, lastEventAt: null }).badge).toBeNull();
});

test("a queued start, a parked chat and the last error each get one badge, in that order of precedence", async () => {
    const ctx = await mkDrawCtx();
    const draw = (o: Record<string, unknown>) => seen(ctx.fns.agent.statusBarDraw({ agentId: "a1", now, ...o }));
    const parked = { message: "Usage limit reached.", resetsAt: now + (3 * 24 + 16) * 3600_000 };
    expect(draw({ nextRunAt: now + 1_500, parked, lastError: "boom" }))
        .toEqual({ badge: "warning:queued · 1.5s", tip: "queued · starts in 1.5s", every: "5", running: false });
    // A start time already passed counts as zero.
    expect(draw({ nextRunAt: now - 4_000 }).badge).toBe("warning:queued · 0.0s");
    expect(draw({ parked, lastError: "boom" }))
        .toEqual({ badge: "warning:parked · 3d 16h", tip: "Usage limit reached. The agent will wake automatically.", every: "30", running: false });
    expect(draw({ parked: { wakeAt: now + 8 * 60_000 } })).toMatchObject({ badge: "warning:parked · 8m", tip: "usage limit The agent will wake automatically." });
    expect(draw({ parked: {} }).badge).toBe("warning:parked");
    expect(draw({ lastError: "boom <x>" })).toEqual({ badge: "danger:error: boom &lt;x&gt;", tip: "boom &lt;x&gt; — send a message to retry", every: "30", running: false });
    const long = "e".repeat(60);
    expect(draw({ lastError: long })).toMatchObject({ badge: `danger:error: ${"e".repeat(40)}…`, tip: `${long} — send a message to retry` });
});

test("the stop part is the send button: a stop control while the chat is busy, the plain send button otherwise", async () => {
    const ctx = await mkDrawCtx();
    const stop = (o: Record<string, unknown>) => ctx.fns.agent.statusBarDraw({ agentId: "a/1", now, part: "stop", ...o }) as string;
    for (const busy of [{ runState: "running" }, { nextRunAt: now + 1_000 }]) {
        const html = stop(busy);
        expect(html).toContain('data-action="stop" data-entity="agent" data-id="a/1"');
        expect(html).toContain('hx-post="/agent/a%2F1/stop"');
        expect(html).toContain('hx-swap="none"');
        expect(html).not.toContain('id="status-bar"');
    }
    const idle = stop({ lastError: "boom" });
    expect(idle).toContain('type="submit"');
    expect(idle).not.toContain("hx-post");
    expect(idle).not.toContain("boom");
});

test("agent.renderStatusBar reads the chat's row and draws what agent.statusBarDraw draws for it", async () => {
    const ctx: any = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    await ctx.fns.session.save({ agent });
    const at = Date.now();
    const draw = (o: Record<string, unknown>) => ctx.fns.agent.statusBarDraw({ agentId: agent.id, now: at, ...o });
    const set = (sql: string, params: unknown[]) => ctx.fns.procs.db.run({ sql: `UPDATE agents SET ${sql} WHERE id = ?`, params: [...params, agent.id] });
    expect(await ctx.fns.agent.renderStatusBar({ agentId: agent.id })).toBe(draw({}));
    await set("last_error = ?", ["boom"]);
    expect(await ctx.fns.agent.renderStatusBar({ agentId: agent.id })).toBe(draw({ lastError: "boom" }));
    // Parked wins over the error; the time left is counted in whole minutes, so a clock tick does not change it.
    await set("scratchpad = ?", [JSON.stringify({ parked: { message: "Limit.", resetsAt: at + 3 * 3600_000 + 30_000 } })]);
    expect(await ctx.fns.agent.renderStatusBar({ agentId: agent.id })).toBe(draw({ lastError: "boom", parked: { message: "Limit.", resetsAt: at + 3 * 3600_000 + 30_000 } }));
    // Running wins over both, and the stop part follows it.
    await set("run_state = 'running', run_started_at = ?", [at - 1_000]);
    expect(seen(await ctx.fns.agent.renderStatusBar({ agentId: agent.id }))).toMatchObject({ running: true, every: "5" });
    expect(await ctx.fns.agent.renderStatusBar({ agentId: agent.id, part: "stop" })).toBe(draw({ part: "stop", runState: "running" }));
});
