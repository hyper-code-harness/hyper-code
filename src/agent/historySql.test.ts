import { test, expect } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

test("historySql runs one read-only SELECT over the history tables", async () => {
    const ctx: any = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:x" });
    const me = a.id ?? a.agent?.id;
    await ctx.fns.session.appendMessage({ id: me, message: { role: "user", content: "mine: timeout in claim" } });
    const r = await ctx.fns.agent.historySql({ agentId: me, sql: `select idx, role, content from messages where agent_id = '${me}' order by idx` });
    expect(r.rows.map((x: any) => x.content)).toContain("mine: timeout in claim");

    await expect(ctx.fns.agent.historySql({ agentId: me, sql: "delete from agent_folds" })).rejects.toThrow(/only one SELECT/);
    await expect(ctx.fns.agent.historySql({ agentId: me, sql: "select 1; select 2" })).rejects.toThrow(/one statement/);
    await expect(ctx.fns.agent.historySql({ agentId: me, sql: "with x as (delete from agent_folds returning 1) select * from x" })).rejects.toThrow(/read-only|data-modifying/);
});

test("historySql caps rows and cuts long values", async () => {
    const ctx: any = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:x" });
    const id = a.id ?? a.agent?.id;
    for (let i = 0; i < 5; i++) await ctx.fns.session.appendMessage({ id, message: { role: "user", content: "x".repeat(1000) } });
    const r = await ctx.fns.agent.historySql({ agentId: id, sql: `select idx, content from messages where agent_id = '${id}' and role = 'user' order by idx`, maxRows: 3, maxChars: 50 });
    expect(r.rows.length).toBe(3);
    expect(r.truncated).toBe(true);
    expect(String(r.rows[0].content)).toContain("[+950 chars]");
});
