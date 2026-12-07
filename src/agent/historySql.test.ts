import { test, expect } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

test("historySql reads only the caller's own line, read-only, through the views", async () => {
    const ctx: any = await mkTestCtx();
    const start = async () => { const a = await ctx.fns.agent.start({ model: "mock:x" }); return a.id ?? a.agent?.id; };
    const me = await start(), other = await start();
    await ctx.fns.session.appendMessage({ id: me, message: { role: "user", content: "mine: timeout in claim" } });
    await ctx.fns.session.appendMessage({ id: me, message: { role: "assistant", content: "", tool_calls: [{ id: "c1", name: "bash", args: { command: "bun test" } }] } });
    await ctx.fns.session.appendMessage({ id: me, message: { role: "tool", tool_call_id: "c1", content: "3 fail" } });
    await ctx.fns.session.appendMessage({ id: other, message: { role: "user", content: "secret of the other agent" } });

    const r = await ctx.fns.agent.historySql({ agentId: me, sql: "select idx, role, tool, snippet(content, 'timeout', 20) s from my_messages order by idx" });
    expect(r.rows.map((x: any) => x.role)).toEqual(["user", "assistant", "tool"]);
    expect(r.rows[2].tool).toBe("bash");
    expect(String(r.rows[0].s)).toContain("timeout");

    const all = await ctx.fns.agent.historySql({ agentId: me, sql: "select content from my_messages" });
    expect(JSON.stringify(all.rows)).not.toContain("other agent");

    for (const bad of [
        "select * from public.messages",
        "select set_config('role', current_setting('role'), true), * from public.agents",
        "select * from history.grants",
    ]) await expect(ctx.fns.agent.historySql({ agentId: me, sql: bad })).rejects.toThrow(/permission denied/);
    await expect(ctx.fns.agent.historySql({ agentId: me, sql: "delete from public.agent_folds" })).rejects.toThrow(/only one SELECT/);
    await expect(ctx.fns.agent.historySql({ agentId: me, sql: "select 1; select 2" })).rejects.toThrow(/one statement/);
    const left = await ctx.fns.procs.db.select({ sql: "select count(*)::int n from history.grants", params: [] });
    expect(left[0].n).toBe(0);
});

test("historySql caps rows and cuts long values", async () => {
    const ctx: any = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:x" });
    const id = a.id ?? a.agent?.id;
    for (let i = 0; i < 5; i++) await ctx.fns.session.appendMessage({ id, message: { role: "user", content: "x".repeat(1000) } });
    const r = await ctx.fns.agent.historySql({ agentId: id, sql: "select idx, content from my_messages order by idx", maxRows: 3, maxChars: 50 });
    expect(r.rows.length).toBe(3);
    expect(r.truncated).toBe(true);
    expect(String(r.rows[0].content)).toContain("[+950 chars]");
});
