import { test, expect } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

async function agentWith(ctx: any, model = "claude-code:claude-opus-5-5") {
    const a = await ctx.fns.agent.start({ model });
    const id = a.id ?? a.agent?.id;
    await ctx.fns.agent.setSelfCompaction({ id, enabled: true });
    return { id, agent: await ctx.fns.session.load({ id }) };
}
const add = async (ctx: any, id: string, m: any) => (await ctx.fns.session.appendMessage({ id, message: m })).idx;
const view = async (ctx: any, agent: any) => {
    const rows = await ctx.fns.session.getMessages({ id: agent.id });
    return ctx.fns.agent.selfCompactionView({ agent, messages: rows });
};

test("end of run: suggestion after +X, keep moves the baseline, no second ask before another +X", async () => {
    const ctx: any = await mkTestCtx();
    const { id, agent } = await agentWith(ctx);
    await add(ctx, id, { role: "user", content: "start" });
    await add(ctx, id, { role: "assistant", content: "ok", usage: { prompt_tokens: 10_000, completion_tokens: 0 } });
    expect((await view(ctx, agent)).numbers.asked).toBeUndefined();     // creates the baseline at ~10K
    await add(ctx, id, { role: "user", content: "next" });
    await add(ctx, id, { role: "assistant", content: "", tool_calls: [{ id: "c", name: "bash", args: {} }] });
    await add(ctx, id, { role: "tool", tool_call_id: "c", content: "x".repeat(4) });
    await add(ctx, id, { role: "assistant", content: "done", usage: { prompt_tokens: 45_000, completion_tokens: 0 } });
    await add(ctx, id, { role: "user", content: "third" });
    const v = await view(ctx, agent);
    expect(v.numbers.asked).toBe("end_of_run");
    expect(v.line).toContain("You decide");
    expect(v.line).toContain("keep it — that is a fine answer");
    const open = await ctx.fns.procs.db.select({ sql: "select reason, status from agent_cleanups where agent_id = ?", params: [id] });
    expect(open).toEqual([{ reason: "end_of_run", status: "open" }]);
    // the run ends without a fold → "nothing", baseline moves to the current size
    await add(ctx, id, { role: "assistant", content: "answer", usage: { prompt_tokens: 46_000, completion_tokens: 0 } });
    await ctx.fns.agent.afterRunSelfCompaction({ agentId: id });
    const closed = await ctx.fns.procs.db.select({ sql: "select status, after_tokens from agent_cleanups where agent_id = ?", params: [id] });
    expect(closed[0].status).toBe("nothing");
    const live = await ctx.fns.session.load({ id });
    expect(live.scratchpad.selfCompaction.baselineTokens).toBe(46_000);
    await add(ctx, id, { role: "user", content: "fourth" });
    expect((await view(ctx, live)).numbers.asked).toBeUndefined();
});

test("critical: interrupts mid-run once per run at 90% of the window", async () => {
    const ctx: any = await mkTestCtx();
    const { id, agent } = await agentWith(ctx);
    await add(ctx, id, { role: "user", content: "go" });
    await add(ctx, id, { role: "assistant", content: "", tool_calls: [{ id: "c", name: "bash", args: {} }], usage: { prompt_tokens: 905_000, completion_tokens: 0 } });
    await add(ctx, id, { role: "tool", tool_call_id: "c", content: "x" });
    const v = await view(ctx, agent);
    expect(v.numbers.asked).toBe("critical");
    expect(v.line).toContain("auto-compaction comes next");
    const again = await view(ctx, await ctx.fns.session.load({ id }));
    expect(again.numbers.asked).toBeUndefined();
});

test("mode prompt is in the system prompt only while the mode is on", async () => {
    const ctx: any = await mkTestCtx();
    const { id, agent } = await agentWith(ctx);
    const on = await ctx.fns.agent.buildLlmRequest({ agent });
    expect(on.messages[0].content).toContain("## Your context (self-compaction)");
    await ctx.fns.agent.setSelfCompaction({ id, enabled: false });
    const off = await ctx.fns.agent.buildLlmRequest({ agent: await ctx.fns.session.load({ id }) });
    expect(off.messages[0].content).not.toContain("self-compaction)");
});

test("no provider count yet: no baseline from our estimate, no suggestion; spent line once counted", async () => {
    const ctx: any = await mkTestCtx();
    const { id, agent } = await agentWith(ctx);
    await add(ctx, id, { role: "user", content: "x".repeat(200_000) });
    const v = await view(ctx, agent);
    expect(v.numbers.asked).toBeUndefined();
    expect(v.numbers.sinceCleanup).toBe(0);
    await add(ctx, id, { role: "assistant", content: "ok", usage: { prompt_tokens: 60_000, completion_tokens: 0, cache_read_tokens: 30_000 } });
    const w = await view(ctx, await ctx.fns.session.load({ id }));
    expect(w.line).toContain("spent this run: 1 request · 60K input (50% cached)");
});

test("a fold made after the provider's last count shows in the total at once", async () => {
    const ctx: any = await mkTestCtx();
    const { id } = await agentWith(ctx);
    await add(ctx, id, { role: "user", content: "read the log" });
    await add(ctx, id, { role: "assistant", content: "", tool_calls: [{ id: "c1", name: "bash", args: { command: "cat log" } }] });
    const t = await add(ctx, id, { role: "tool", tool_call_id: "c1", content: "LOG ".repeat(40_000) });
    await add(ctx, id, { role: "assistant", content: "done", usage: { prompt_tokens: 80_000, completion_tokens: 0 } });
    const before = (await view(ctx, await ctx.fns.session.load({ id }))).numbers.total;
    const f = await ctx.fns.agent.fold({ agentId: id, from: t, to: t, summary: "log: nothing useful" });
    expect(f.ok).toBe(true);
    const after = (await view(ctx, await ctx.fns.session.load({ id }))).numbers.total;
    expect(before - after).toBeGreaterThan(30_000);
    await ctx.fns.agent.unfold({ agentId: id, target: `#${t}` });
    const back = (await view(ctx, await ctx.fns.session.load({ id }))).numbers.total;
    expect(Math.abs(back - before)).toBeLessThan(100);
});
