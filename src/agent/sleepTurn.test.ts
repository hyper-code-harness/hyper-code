import { test, expect } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

async function grown(ctx: any) {
    const a = await ctx.fns.agent.start({ model: "mock:x" });
    const id = a.id ?? a.agent?.id;
    await ctx.fns.agent.setSelfCompaction({ id, enabled: true });
    const add = async (m: any) => (await ctx.fns.session.appendMessage({ id, message: m })).idx;
    const h = await add({ role: "user", content: "look at the logs" });
    await add({ role: "assistant", content: "", tool_calls: [{ id: "c1", name: "bash", args: { command: "cat log" } }] });
    await add({ role: "tool", tool_call_id: "c1", content: "LOG ".repeat(40_000) });
    const a2 = await add({ role: "assistant", content: "Timeout in claim.", usage: { prompt_tokens: 45_000, completion_tokens: 0 } });
    await ctx.fns.session.mutateScratchpad({ id, mutate: (s: any) => { s.selfCompaction = { baselineTokens: 5_000, baselineIdx: -1 }; } });
    return { id, h, a2 };
}

test("scheduleSleep: only above the threshold; a human message cancels it", async () => {
    const ctx: any = await mkTestCtx();
    const { id } = await grown(ctx);
    const s = await ctx.fns.agent.scheduleSleep({ agentId: id });
    expect(s.scheduled).toBe(true);
    const jobs = await ctx.fns.procs.db.select({ sql: "select status from jobs where agent_id = ? and runner = 'sleep'", params: [id] });
    expect(jobs).toEqual([{ status: "running" }]);
    await ctx.fns.agent.submitMessage({ agentId: id, text: "hi again" });
    const after = await ctx.fns.procs.db.select({ sql: "select status, outcome_reason from jobs where agent_id = ? and runner = 'sleep'", params: [id] });
    expect(after).toEqual([{ status: "cancelled", outcome_reason: "human_message" }]);
});

test("sleepTurn: a hidden fork folds the parent's piece, closes the cleanup, leaves no trace in the chat, is deleted", async () => {
    const ctx: any = await mkTestCtx();
    const { id, h, a2 } = await grown(ctx);
    await ctx.fns.session.mutateScratchpad({ id, mutate: (s: any) => { s.mockLLM = { turns: [
        { toolCalls: [{ name: "eval", args: { code: "fold" } }] },
        { text: "Folded the log reading." },
    ] }; } });
    // The fork folds through eval (no fold tool): the stubbed repl.eval does what the model's code would.
    ctx.state.registry.repl.eval = async () => JSON.stringify(await ctx.fns.agent.fold({ agentId: id, from: h, to: a2, summary: "Logs read: timeout in claim." }));
    const eventsBefore = (await ctx.fns.procs.db.select({ sql: "select count(*)::int n from events where agent_id = ? and type in ('assistant','user','tool_call')", params: [id] }))[0].n;
    const r = await ctx.fns.agent.sleepTurn({ agentId: id });
    expect(r.status).toBe("applied");
    const folds = await ctx.fns.procs.db.select({ sql: "select from_idx, to_idx, summary from agent_folds where agent_id = ?", params: [id] });
    expect(folds).toEqual([{ from_idx: h, to_idx: a2, summary: "Logs read: timeout in claim." }]);
    const c = await ctx.fns.procs.db.select({ sql: "select reason, status from agent_cleanups where agent_id = ?", params: [id] });
    expect(c).toEqual([{ reason: "sleep", status: "applied" }]);
    const eventsAfter = (await ctx.fns.procs.db.select({ sql: "select count(*)::int n from events where agent_id = ? and type in ('assistant','user','tool_call')", params: [id] }))[0].n;
    expect(eventsAfter).toBe(eventsBefore);
    const forks = await ctx.fns.procs.db.select({ sql: "select count(*)::int n from agents where parent_id = ?", params: [id] });
    expect(forks[0].n).toBe(0);
    const p = await ctx.fns.agent.contextProjection({ agentId: id, model: "mock:x" });
    expect(p.messages.some((m: any) => String(m.content).includes("LOG LOG"))).toBe(false);
});

test("sleepTurn: a person writing during the turn discards the folds", async () => {
    const ctx: any = await mkTestCtx();
    const { id, h, a2 } = await grown(ctx);
    await ctx.fns.session.mutateScratchpad({ id, mutate: (s: any) => { s.mockLLM = { turns: [
        { toolCalls: [{ name: "eval", args: { code: "fold" } }] },
        { text: "Folded." },
    ] }; } });
    const original = ctx.fns.agent.fold;
    ctx.state.registry.agent.fold = async (c: any, s: any, o: any) => {
        const r = await original(o);
        await ctx.fns.session.appendMessage({ id, message: { role: "user", content: "are you there?" } });
        return r;
    };
    ctx.state.registry.repl.eval = async () => JSON.stringify(await ctx.fns.agent.fold({ agentId: id, from: h, to: a2, summary: "Logs read." }));
    const r = await ctx.fns.agent.sleepTurn({ agentId: id });
    expect(r.status).toBe("discarded");
    const folds = await ctx.fns.procs.db.select({ sql: "select count(*)::int n from agent_folds where agent_id = ? and undone_at is null", params: [id] });
    expect(folds[0].n).toBe(0);
    const c = await ctx.fns.procs.db.select({ sql: "select status from agent_cleanups where agent_id = ?", params: [id] });
    expect(c).toEqual([{ status: "discarded" }]);
});
