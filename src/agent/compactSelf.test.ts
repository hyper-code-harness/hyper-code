import { test, expect } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

test("compactSelf hands over everything before the newest human message, keeps pairs whole, counts in stats", async () => {
    const ctx: any = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:x" });
    const id = a.id ?? a.agent?.id;
    const add = async (m: any) => (await ctx.fns.session.appendMessage({ id, message: m })).idx;
    await add({ role: "user", content: "task one" });
    const c1 = await add({ role: "assistant", content: "", tool_calls: [{ id: "c1", name: "bash", args: {} }] });
    const r1 = await add({ role: "tool", tool_call_id: "c1", content: "OUT1 ".repeat(3000) });
    await add({ role: "assistant", content: "", tool_calls: [{ id: "c2", name: "read", args: {} }] });
    const r2 = await add({ role: "tool", tool_call_id: "c2", content: "IMPORTANT schema text" });
    await add({ role: "assistant", content: "task one done" });
    const h2 = await add({ role: "user", content: "now task two" });

    expect((await ctx.fns.agent.compactSelf({ agentId: id, state: "" })).ok).toBe(false);
    const r = await ctx.fns.agent.compactSelf({ agentId: id, state: "Task one done: bash ran clean.", next: "Task two.", keep: [r2] });
    expect(r.ok).toBe(true);
    expect(r.from).toBe(0);
    expect(r.to).toBe(h2 - 1);
    const p = await ctx.fns.agent.contextProjection({ agentId: id, model: "mock:x" });
    const texts = p.messages.map((m: any) => String(m.content));
    expect(texts[0]).toContain("stage hand-off");
    expect(texts[0]).toContain("Next: Task two.");
    expect(texts.some((t: string) => t.includes("OUT1"))).toBe(false);
    expect(texts.some((t: string) => t.includes("IMPORTANT schema text"))).toBe(true);
    // the kept result brought its call: no orphan result
    const kept = p.messages.filter((m: any) => m.idx === r2 || m.idx === r2 - 1).map((m: any) => m.role);
    expect(kept).toEqual(["assistant", "tool"]);
    expect(texts[texts.length - 1]).toBe("now task two");
    expect(p.messages.some((m: any) => m.idx === c1 || m.idx === r1)).toBe(false);

    await ctx.fns.agent.closeCleanup({ agentId: id, afterTokens: 300 });
    const stats = await ctx.fns.agent.selfCompactionStats({ agentId: id });
    const total = stats.byReason.find((x: any) => x.reason === "total");
    expect(total.cleanups).toBe(1);
    expect(total.applied).toBe(1);
    expect(total.folds).toBe(1);
    expect(Number(total.tokens_folded)).toBeGreaterThan(3000);
});
