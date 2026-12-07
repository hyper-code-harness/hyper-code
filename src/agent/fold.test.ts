import { test, expect } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

async function setup() {
    const ctx: any = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:x" });
    const id = a.id ?? a.agent?.id;
    const add = async (m: any) => (await ctx.fns.session.appendMessage({ id, message: m })).idx;
    const h1 = await add({ role: "user", content: "please look at the logs, but do not change the DB schema" });
    const a1 = await add({ role: "assistant", content: "", tool_calls: [{ id: "c1", name: "bash", args: { command: "cat log" } }] });
    const t1 = await add({ role: "tool", tool_call_id: "c1", content: "LOG ".repeat(4000) + "timeout in claim" });
    const a2 = await add({ role: "assistant", content: "The logs show a timeout in claim." });
    const h2 = await add({ role: "user", content: "ok, fix it" });
    return { ctx, id, h1, a1, t1, a2, h2 };
}

test("fold refuses bad requests and changes nothing", async () => {
    const { ctx, id, h1, a1, t1, h2 } = await setup();
    expect((await ctx.fns.agent.fold({ agentId: id, from: h1, to: t1, lesson: "" })).reason).toContain("lesson is empty");
    expect((await ctx.fns.agent.fold({ agentId: id, from: t1, to: t1, lesson: "x" })).reason).toContain("answers a call before");
    expect((await ctx.fns.agent.fold({ agentId: id, from: h1, to: a1, lesson: "x" })).reason).toContain("result after");
    expect((await ctx.fns.agent.fold({ agentId: id, from: h1, to: h2, lesson: "x" })).reason).toContain("not answered yet");
    const rows = await ctx.fns.procs.db.select({ sql: "SELECT count(*)::int n FROM agent_folds WHERE agent_id = ?", params: [id] });
    expect(rows[0].n).toBe(0);
});

test("fold replaces the piece in the projection, keeps a pointer for the human, recall and undo bring it back", async () => {
    const { ctx, id, h1, a1, t1, a2, h2 } = await setup();
    const r = await ctx.fns.agent.fold({ agentId: id, from: h1, to: a2, lesson: "Logs: timeout in claim.", constraints: "do not change the DB schema" });
    expect(r.ok).toBe(true);
    expect((await ctx.fns.agent.fold({ agentId: id, from: a1, to: a2, lesson: "again" })).reason).toContain("overlaps");
    const p = await ctx.fns.agent.contextProjection({ agentId: id, model: "mock:x" });
    const texts = p.messages.map((m: any) => String(m.content));
    expect(texts.some((t: string) => t.startsWith(`[#${h1}–#${a2} folded · ${r.cleanup}`) && t.includes("constraints: do not change the DB schema"))).toBe(true);
    expect(texts.some((t: string) => t === `[#${h1} human · folded · recall("#${h1}")]`)).toBe(true);
    expect(texts.some((t: string) => t.includes("LOG LOG"))).toBe(false);
    expect(texts[texts.length - 1]).toBe("ok, fix it");
    // history itself is untouched
    expect(p.history.length).toBe(5);

    const page1 = await ctx.fns.agent.recall({ agentId: id, query: `#${t1}` });
    expect(page1).toContain(`recall("#${t1}:8000")`);
    expect(await ctx.fns.agent.recall({ agentId: id, query: `#${t1}:15990` })).toContain("timeout in claim");
    expect(await ctx.fns.agent.recall({ agentId: id, query: `#${h1}-#${a2}` })).toContain("tool:bash");
    expect(await ctx.fns.agent.recall({ agentId: id, query: r.cleanup })).toContain("Logs: timeout in claim.");

    const closed = await ctx.fns.agent.closeCleanup({ agentId: id, afterTokens: 500 });
    expect(closed.status).toBe("applied");
    const ev = await ctx.fns.procs.db.select({ sql: "SELECT payload FROM events WHERE agent_id = ? AND type = 'cleanup'", params: [id] });
    expect(ev.length).toBe(1);
    const html = await (await ctx.fns.chat.cleanupPopup({ agentId: id, cleanupId: closed.id })).text();
    expect(html).toContain("Logs: timeout in claim.");
    expect(html).toContain("chat.undoCleanup");

    await ctx.fns.agent.undoCleanup({ agentId: id, cleanupId: closed.id });
    const back = await ctx.fns.agent.contextProjection({ agentId: id, model: "mock:x" });
    expect(back.messages.some((m: any) => String(m.content).includes("LOG LOG"))).toBe(true);
    expect(back.messages.length).toBe(5);
});

test("fold tools ship only while the mode is on", async () => {
    const { ctx, id } = await setup();
    const agent = await ctx.fns.session.load({ id });
    await ctx.fns.agent.buildLlmRequest({ agent });
    expect(ctx.fns.agent.wireTools({ agent, api: "anthropic" }).map((t: any) => t.name)).not.toContain("fold");
    await ctx.fns.agent.setSelfCompaction({ id, enabled: true });
    const req = await ctx.fns.agent.buildLlmRequest({ agent });
    const names = ctx.fns.agent.wireTools({ agent, api: "anthropic" }).map((t: any) => t.name);
    expect(names).toEqual(expect.arrayContaining(["fold", "recall", "folds", "historySql"]));
    expect(req.messages[0].content).toContain("fold({ from, to?, lesson, constraints? })");
});
