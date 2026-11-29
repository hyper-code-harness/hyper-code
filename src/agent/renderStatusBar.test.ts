// agent.renderStatusBar says the model of a chat's run status from its row and events, counted to a given `now`;
// the test reads the words, not the markup (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

const now = Date.UTC(2026, 10, 29, 10, 0, 0);

async function chat() {
    const ctx: any = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    await ctx.fns.session.save({ agent });
    const id: string = agent.id;
    return {
        ctx, id,
        status: (opts: Record<string, unknown> = {}) => ctx.fns.agent.renderStatusBar({ agentId: id, now, onlyModel: true, ...opts }),
        set: (sql: string, params: unknown[] = []) => ctx.fns.procs.db.run({ sql: `UPDATE agents SET ${sql} WHERE id = ?`, params: [...params, id] }),
        event: (type: string, ago: number) => ctx.fns.session.appendEvent({ id, event: { type }, ts: now - ago }),
    };
}

test("an idle chat says nothing and refreshes rarely; the last error is one red badge, cut on the badge and whole in the tooltip", async () => {
    const c = await chat();
    expect(await c.status()).toEqual({ agentId: c.id, running: false, every: 30 });
    await c.set("last_error = ?", ["boom <x>"]);
    expect(await c.status()).toEqual({ agentId: c.id, running: false, every: 30, badge: { text: "error: boom <x>", tone: "danger", tip: "boom <x> — send a message to retry" } });
    const long = "e".repeat(60);
    await c.set("last_error = ?", [long]);
    expect((await c.status()).badge).toEqual({ text: `error: ${"e".repeat(40)}…`, tone: "danger", tip: `${long} — send a message to retry` });
    // What the chat shows is exactly that model, drawn — nothing is added past it.
    expect(await c.ctx.fns.agent.renderStatusBar({ agentId: c.id, now })).toBe(c.ctx.fns.agent.statusBarDraw(await c.status()));
});

test("a chat parked on a usage limit says how long is left; parking wins over the error, a queued start over both", async () => {
    const c = await chat();
    await c.set("last_error = ?", ["boom"]);
    await c.set("scratchpad = ?", [JSON.stringify({ parked: { message: "Usage limit reached.", resetsAt: now + (3 * 24 + 16) * 3600_000 } })]);
    expect((await c.status()).badge).toEqual({ text: "parked · 3d 16h", tone: "warning", tip: "Usage limit reached. The agent will wake automatically." });
    await c.set("scratchpad = ?", [JSON.stringify({ parked: { wakeAt: now + 8 * 60_000 } })]);
    expect((await c.status()).badge).toEqual({ text: "parked · 8m", tone: "warning", tip: "usage limit The agent will wake automatically." });
    await c.set("scratchpad = ?", [JSON.stringify({ parked: {} })]);
    expect((await c.status()).badge.text).toBe("parked");

    await c.set("next_run_at = ?", [now + 1_500]);
    expect(await c.status()).toEqual({ agentId: c.id, running: false, every: 5, badge: { text: "queued · 1.5s", tone: "warning", tip: "queued · starts in 1.5s" } });
    // A start time already passed counts as zero.
    await c.set("next_run_at = ?", [now - 4_000]);
    expect((await c.status()).badge.text).toBe("queued · 0.0s");
});

test("a normal run says nothing; with no event for over a minute it is quiet, and the tooltip gives the numbers", async () => {
    const c = await chat();
    await c.set("run_state = 'running', run_started_at = ?, last_error = ?", [now - 200_000, "old error"]);
    // Nothing happened yet: nothing to call quiet. The error of an earlier run is not shown while this one runs.
    expect(await c.status()).toEqual({ agentId: c.id, running: true, every: 5 });
    await c.event("tool_call", 150_000);
    await c.event("tool_call", 120_000);
    await c.event("tool_call", 90_000);
    expect(await c.status()).toEqual({ agentId: c.id, running: true, every: 5, badge: { text: "quiet 1m", tone: "warning", tip: "running 3m · 3 tool calls · last event 90s ago" } });
    // The same run a little earlier — exactly a minute after the last event — is not yet quiet.
    expect(await c.status({ now: now - 30_000 })).toEqual({ agentId: c.id, running: true, every: 5 });
    // One call is said in the singular; long runs in hours and minutes.
    await c.set("run_started_at = ?", [now - 2 * 3600_000 - 5 * 60_000]);
    expect((await c.status({ now: now + 4_000 })).badge.tip).toBe("running 2h 5m · 3 tool calls · last event 94s ago");
    await c.set("run_started_at = ?", [now - 100_000]);
    expect((await c.status()).badge.tip).toBe("running 1m · 1 tool call · last event 90s ago");
});

test("the stop part says only whether the chat is busy: running or queued", async () => {
    const c = await chat();
    expect(await c.status({ part: "stop" })).toEqual({ agentId: c.id, part: "stop", busy: false });
    await c.set("next_run_at = ?", [now + 1_000]);
    expect(await c.status({ part: "stop" })).toEqual({ agentId: c.id, part: "stop", busy: true });
    await c.set("next_run_at = NULL, run_state = 'running', run_started_at = ?", [now - 1_000]);
    const stop = await c.status({ part: "stop" });
    expect(stop).toEqual({ agentId: c.id, part: "stop", busy: true });
    expect(await c.ctx.fns.agent.renderStatusBar({ agentId: c.id, now, part: "stop" })).toBe(c.ctx.fns.agent.statusBarDraw(stop));
});
