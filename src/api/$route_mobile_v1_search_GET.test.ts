import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import route from "./$route_mobile_v1_search_GET";

const get = (ctx: any, qs: string) => route(ctx, null, { req: new Request(`http://localhost/api/mobile/v1/search?${qs}`), params: {} });

test("search finds person and agent messages across listed chats with their titles", async () => {
    const ctx = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:echo", title: "Walrus chat" });
    const b = await ctx.fns.agent.start({ model: "mock:echo", title: "Other" });
    const hidden = await ctx.fns.agent.start({ model: "mock:echo", title: "Hidden" });
    await ctx.fns.procs.db.run({ sql: "UPDATE agents SET visibility = 'hidden' WHERE id = ?", params: [hidden.id] });
    await ctx.fns.session.appendMessage({ id: a.id, message: { role: "user", content: "plan the walrus migration" } });
    await ctx.fns.session.appendMessage({ id: b.id, message: { role: "assistant", content: "walrus answer" } });
    await ctx.fns.session.appendMessage({ id: b.id, message: { role: "tool", content: "walrus tool output", tool_call_id: "t1" } as any });
    await ctx.fns.session.appendMessage({ id: hidden.id, message: { role: "user", content: "walrus secret" } });

    const body: any = await (await get(ctx, "q=walrus")).json();
    expect(body.hits.map((h: any) => h.agentId).sort()).toEqual([a.id, b.id].sort());
    expect(body.hits.every((h: any) => h.role === "user" || h.role === "assistant")).toBe(true);
    expect(body.hits.find((h: any) => h.agentId === a.id).title).toBe("Walrus chat");

    const one: any = await (await get(ctx, `q=walrus&agent=${b.id}`)).json();
    expect(one.hits.map((h: any) => h.agentId)).toEqual([b.id]);
    expect((await get(ctx, "q=")).status).toBe(400);
});
