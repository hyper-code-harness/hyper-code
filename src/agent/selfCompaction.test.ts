import { test, expect } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

test("selfCompactionConfig: off by default, per-agent override, delta capped by window", async () => {
    const ctx: any = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:x" });
    const id = a.id ?? a.agent?.id;
    expect((await ctx.fns.agent.selfCompactionConfig({ agentId: id })).enabled).toBe(false);
    await ctx.fns.agent.setSelfCompaction({ id, enabled: true });
    expect((await ctx.fns.agent.selfCompactionConfig({ agentId: id })).enabled).toBe(true);
    await ctx.fns.agent.setSelfCompaction({ id, enabled: null });
    expect((await ctx.fns.agent.selfCompactionConfig({ agentId: id })).enabled).toBe(false);
    // 15% of a 128K window is below 30K
    expect((await ctx.fns.agent.selfCompactionConfig({ agentId: id, model: "lmstudio:qwen-3" })).deltaTokens).toBe(19200);
    expect((await ctx.fns.agent.selfCompactionConfig({ agentId: id, model: "claude-code:claude-opus-5-5" })).deltaTokens).toBe(30000);
});

test("/selfcompact toggles the mode and never reaches the transcript", async () => {
    const ctx: any = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:x" });
    const id = a.id ?? a.agent?.id;
    const before = (await ctx.fns.procs.db.select({ sql: "SELECT count(*)::int n FROM messages WHERE agent_id = ?", params: [id] }))[0].n;
    const out = await ctx.fns.agent.submitMessage({ agentId: id, text: "/selfcompact on" });
    expect(out.messageIdx).toBe(-1);
    expect((await ctx.fns.agent.selfCompactionConfig({ agentId: id })).enabled).toBe(true);
    await ctx.fns.agent.submitMessage({ agentId: id, text: "/selfcompact" });
    expect((await ctx.fns.agent.selfCompactionConfig({ agentId: id })).enabled).toBe(false);
    const after = (await ctx.fns.procs.db.select({ sql: "SELECT count(*)::int n FROM messages WHERE agent_id = ?", params: [id] }))[0].n;
    expect(after).toBe(before);
    const events = await ctx.fns.procs.db.select({ sql: "SELECT payload FROM events WHERE agent_id = ? AND type = 'self_compaction_changed'", params: [id] });
    expect(events.length).toBe(2);
});

test("popup draws three choices and the thresholds", async () => {
    const ctx: any = await mkTestCtx();
    const html = ctx.fns.chat.selfCompactionPopupDraw({ agentId: "a1", choice: "on", globalOn: false, deltaK: 30, pauseSec: 150, criticalPercent: 90 });
    expect(html).toContain('hx-popup="chat.saveSelfCompaction"');
    expect(html).toContain('value="on" checked');
    expect(html).toContain("Global default (off)");
    expect(html).toContain("+30K");
});

test("assistant usage is stored on the message row", async () => {
    const ctx: any = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:x" });
    const id = a.id ?? a.agent?.id;
    const { idx } = await ctx.fns.session.appendMessage({ id, message: { role: "assistant", content: "hi", usage: { prompt_tokens: 1200, completion_tokens: 30 } } });
    const row = (await ctx.fns.procs.db.select({ sql: "SELECT usage FROM messages WHERE agent_id = ? AND idx = ?", params: [id, idx] }))[0];
    expect(Number((typeof row.usage === "string" ? JSON.parse(row.usage) : row.usage).prompt_tokens)).toBe(1200);
});

test("estimateTokens counts an image by size, not by base64 length", async () => {
    const ctx: any = await mkTestCtx();
    const img = "A".repeat(800_000);
    const n = ctx.fns.compaction.estimateTokens({ messages: [
        { role: "tool", content: JSON.stringify([{ type: "text", text: "[image: a.png]" }, { type: "image", data: img, mimeType: "image/png" }]) },
        { role: "user", content: [{ type: "image", data: img, width: 400, height: 300 }] },
        { role: "user", content: "x".repeat(400) },
    ] });
    expect(n).toBe(Math.ceil(14 / 4 + 1600 + 15 * 11 + 100));
});

test("selfCompactionView: off changes nothing", async () => {
    const ctx: any = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:x" });
    const agent = ctx.state.agent[a.id ?? a.agent?.id] ?? await ctx.fns.session.load({ id: a.id ?? a.agent?.id });
    const msgs = [{ role: "user", idx: 0, content: "hi" }];
    const out = await ctx.fns.agent.selfCompactionView({ agent, messages: msgs });
    expect(out.line).toBeNull();
    expect(out.messages).toBe(msgs);
});

test("selfCompactionView: labels foldable rows, reports growth, keeps a baseline", async () => {
    const ctx: any = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "claude-code:claude-opus-5-5" });
    const id = a.id ?? a.agent?.id;
    await ctx.fns.agent.setSelfCompaction({ id, enabled: true });
    const agent = await ctx.fns.session.load({ id });
    await ctx.fns.session.appendMessage({ id, message: { role: "user", content: "first" } });
    await ctx.fns.session.appendMessage({ id, message: { role: "assistant", content: "", tool_calls: [{ id: "t1", name: "bash", args: {} }], usage: { prompt_tokens: 10_000, completion_tokens: 0 } } });
    const hIdx = (await ctx.fns.session.appendMessage({ id, message: { role: "user", content: "second" } })).idx;
    const aIdx = (await ctx.fns.session.appendMessage({ id, message: { role: "assistant", content: "", tool_calls: [{ id: "t2", name: "bash", args: {} }], usage: { prompt_tokens: 50_000, completion_tokens: 0 } } })).idx;
    const msgs = [
        { role: "user", idx: hIdx, content: "second" },
        { role: "user", idx: 99, message_type: "status_line", content: "status" },
        { role: "assistant", idx: aIdx, content: "", tool_calls: [{ id: "t2", name: "bash", args: {} }] },
        { role: "tool", idx: aIdx + 1, tool_call_id: "t2", content: "x".repeat(48_000) },
    ];
    const first = await ctx.fns.agent.selfCompactionView({ agent, messages: msgs });
    expect(first.messages[0].content).toBe(`[#${hIdx}] second`);
    expect(first.messages[1].content).toBe("status");
    expect(first.messages[2].content).toBe("");
    expect(first.messages[3].content.startsWith(`[#${aIdx + 1} · 12K] `)).toBe(true);
    // total = 50K (last usage) + 12K tool result after it; run started at 10K
    expect(Math.abs(first.numbers.total - 62_000)).toBeLessThan(10); // + the status row
    expect(Math.abs(first.numbers.run - 52_000)).toBeLessThan(10);
    expect(first.numbers.sinceCleanup).toBe(0); // baseline created now
    expect(first.line).toContain("this run +52K");
    expect(first.line).toContain("94% of window left");
    // grows by 20K → since cleanup +20K
    const grown = [...msgs, { role: "user", idx: aIdx + 2, content: "y".repeat(80_000) }];
    const second = await ctx.fns.agent.selfCompactionView({ agent, messages: grown });
    expect(Math.abs(second.numbers.sinceCleanup - 20_000)).toBeLessThan(10);
    // shrank (compaction) → baseline lowered
    const third = await ctx.fns.agent.selfCompactionView({ agent, messages: [msgs[0]] });
    expect(third.numbers.sinceCleanup).toBe(0);
});

test("setSelfCompaction refuses a wrong call instead of writing a global override", async () => {
    const ctx: any = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:x" });
    const id = a.id ?? a.agent?.id;
    await expect(ctx.fns.agent.setSelfCompaction({ agentId: id, enabled: true })).rejects.toThrow(/unknown option agentId/);
    await expect(ctx.fns.agent.setSelfCompaction({ id: "", enabled: true })).rejects.toThrow(/id is required/);
    await expect(ctx.fns.agent.setSelfCompaction({ id: "nope-xyz", enabled: true })).rejects.toThrow(/no agent/);
    await expect(ctx.fns.settings.set({ module: "agent", scopeType: "agent", key: "selfCompaction", value: true })).rejects.toThrow(/needs a scopeId/);
    const rows = await ctx.fns.procs.db.select({ sql: "SELECT scope_id FROM settings WHERE key = 'selfCompaction'", params: [] });
    expect(rows).toEqual([]);
    expect((await ctx.fns.agent.setSelfCompaction({ id, enabled: true })).enabled).toBe(true);
});
