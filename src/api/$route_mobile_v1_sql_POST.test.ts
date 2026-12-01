import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import route from "./$route_mobile_v1_sql_POST";

const call = (ctx: any, user: any, body: unknown) => route(ctx, { user } as any, { req: new Request("http://localhost/api/mobile/v1/sql", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), params: {} });

test("owners read with params and a row cap; members and anonymous callers are refused", async () => {
    const ctx = await mkTestCtx();
    await ctx.fns.agent.start({ model: "mock:echo", title: "One" });
    await ctx.fns.agent.start({ model: "mock:echo", title: "Two" });
    const owner = { id: "o", role: "owner" };
    const ok: any = await (await call(ctx, owner, { sql: "SELECT title FROM agents WHERE title = $1", params: ["Two"] })).json();
    expect(ok).toMatchObject({ columns: ["title"], rows: [{ title: "Two" }], truncated: false });
    const capped: any = await (await call(ctx, owner, { sql: "SELECT generate_series(1, 50) AS n", limit: 3 })).json();
    expect(capped.rows).toHaveLength(3);
    expect(capped.truncated).toBe(true);
    expect((await call(ctx, { id: "m", role: "member" }, { sql: "SELECT 1" })).status).toBe(403);
    expect((await call(ctx, undefined, { sql: "SELECT 1" })).status).toBe(403);
});

test("nothing writes: DML, data-modifying CTEs, several statements and escaping the transaction all fail", async () => {
    const ctx = await mkTestCtx();
    const owner = { id: "o", role: "owner" };
    for (const sql of [
        "DELETE FROM agents",
        "WITH x AS (DELETE FROM agents RETURNING 1) SELECT * FROM x",
        "SELECT 1; DELETE FROM agents",
        "SELECT 1) AS a; COMMIT; DELETE FROM agents; SELECT (1",
        "SELECT set_config('transaction_read_only', 'off', true)",
    ]) {
        const res = await call(ctx, owner, { sql });
        expect(res.status).toBe(400);
    }
    const a = await ctx.fns.agent.start({ model: "mock:echo", title: "Keep" });
    expect((await call(ctx, owner, { sql: `SELECT 1) AS a; COMMIT; DELETE FROM agents WHERE id = '${a.id}'; SELECT (1` })).status).toBe(400);
    expect(await ctx.fns.procs.db.select({ sql: "SELECT id FROM agents WHERE id = ?", params: [a.id] })).toHaveLength(1);
});
