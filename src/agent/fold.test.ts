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
    expect((await ctx.fns.agent.fold({ agentId: id, from: h1, to: t1, summary: "" })).reason).toContain("summary is empty");
        expect((await ctx.fns.agent.fold({ agentId: id, from: h1, to: a1, summary: "x" })).reason).toContain("try from #");
    expect((await ctx.fns.agent.fold({ agentId: id, from: h1, to: h2, summary: "x" })).reason).toContain("not answered yet");
    const rows = await ctx.fns.procs.db.select({ sql: "SELECT count(*)::int n FROM agent_folds WHERE agent_id = ?", params: [id] });
    expect(rows[0].n).toBe(0);
});

test("fold replaces the piece in the projection, keeps a pointer for the human, recall and undo bring it back", async () => {
    const { ctx, id, h1, a1, t1, a2, h2 } = await setup();
    const r = await ctx.fns.agent.fold({ agentId: id, from: h1, to: a2, summary: "Logs: timeout in claim.", lesson: "claim needs a lock timeout", constraints: "do not change the DB schema" });
    expect(r.ok).toBe(true);
    expect((await ctx.fns.agent.fold({ agentId: id, from: a1, to: a2, summary: "again" })).reason).toContain("overlaps");
    const p = await ctx.fns.agent.contextProjection({ agentId: id, model: "mock:x" });
    const texts = p.messages.map((m: any) => String(m.content));
    expect(texts.some((t: string) => t.startsWith(`[#${h1}–#${a2} folded · ${r.cleanup}`) && t.includes("constraints: do not change the DB schema"))).toBe(true);
    expect(texts.some((t: string) => t.includes("lesson: claim needs a lock timeout"))).toBe(true);
    expect(texts.some((t: string) => t.includes(`humans inside: #${h1} — recall("#idx") reads one`))).toBe(true);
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

test("the mode adds a prompt section, never tools", async () => {
    const { ctx, id } = await setup();
    const agent = await ctx.fns.session.load({ id });
    const off = await ctx.fns.agent.buildLlmRequest({ agent });
    expect(off.messages[0].content).not.toContain("## Your context (self-compaction)");
    await ctx.fns.agent.setSelfCompaction({ id, enabled: true });
    const req = await ctx.fns.agent.buildLlmRequest({ agent });
    const names = ctx.fns.agent.wireTools({ agent, api: "anthropic" }).map((t: any) => t.name);
    for (const n of ["fold", "recall", "compactSelf", "unfold", "folds", "historySql"]) expect(names).not.toContain(n);
    expect(req.messages[0].content).toContain("ctx.fns.agent.fold({ agentId, from, to?, summary");
});

test("fold of a single tool result replaces only its text; unfold brings it back; the folded-history note stays while folds exist", async () => {
    const { ctx, id, a1, t1 } = await setup();
    const r = await ctx.fns.agent.fold({ agentId: id, from: t1, to: t1, summary: "log: timeout in claim at line 4000" });
    expect(r.ok).toBe(true);
    const p = await ctx.fns.agent.contextProjection({ agentId: id, model: "mock:x" });
    const call = p.messages.find((m: any) => m.idx === a1);
    const res = p.messages.find((m: any) => m.idx === t1);
    expect(call.tool_calls[0].id).toBe("c1");
    expect(res.role).toBe("tool");
    expect(res.tool_call_id).toBe("c1");
    expect(String(res.content).startsWith(`[#${t1} · `)).toBe(true);
    expect(String(res.content)).toContain("→ summarized");
    expect(String(res.content)).not.toContain("LOG LOG");

    // mode is off: a short note says how to recall/unfold because a fold is active
    const agent = await ctx.fns.session.load({ id });
    const req = await ctx.fns.agent.buildLlmRequest({ agent });
    expect(req.messages[0].content).toContain("## Folded history");
    expect(req.messages[0].content).toContain("ctx.fns.agent.unfold({ agentId: agent.id");

    const u = await ctx.fns.agent.unfold({ agentId: id, target: `#${t1}` });
    expect(u.ok).toBe(true);
    const back = await ctx.fns.agent.contextProjection({ agentId: id, model: "mock:x" });
    expect(String(back.messages.find((m: any) => m.idx === t1).content)).toContain("LOG LOG");
    expect((await ctx.fns.agent.unfold({ agentId: id, target: `#${t1}` })).ok).toBe(false);
});

test("a refused fold names the paired row and a range that works", async () => {
    const { ctx, id, a1, t1, a2 } = await setup();
    const r = await ctx.fns.agent.fold({ agentId: id, from: t1, to: a2, summary: "logs" });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain(`answers the call at #${a1}`);
    expect(r.reason).toContain(`try from #${a1} to #${a2}`);
});
