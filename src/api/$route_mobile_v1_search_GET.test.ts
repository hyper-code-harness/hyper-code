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

test("search finds files by name and by their text, and the file downloads through the chat", async () => {
    const ctx = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:echo", title: "Docs" });
    const other = await ctx.fns.agent.start({ model: "mock:echo", title: "Other" });
    const send = (id: string, file: File, text = "see attached") => {
        const form = new FormData();
        form.set("text", text); form.set("debounceMs", "30000"); form.append("files", file);
        return ctx.fns.procs.http.dispatch({ method: "POST", url: `/api/mobile/v1/agents/${id}/messages`, body: form });
    };
    expect((await send(a.id, new File(["quarterly budget: walrus tusks 42 units"], "budget-q3.txt", { type: "text/plain" }))).status).toBe(202);
    expect((await send(a.id, new File(["nothing here"], "walrus-plan.md", { type: "text/markdown" }))).status).toBe(202);
    await send(other.id, new File(["zebra"], "zebra.txt", { type: "text/plain" }));

    const byName: any = await (await get(ctx, "q=walrus%20plan")).json();
    expect(byName.hits[0]).toMatchObject({ kind: "file", agentId: a.id, title: "Docs", attachment: { name: "walrus-plan.md" } });
    const byText: any = await (await get(ctx, "q=tusks")).json();
    const hit = byText.hits.find((h: any) => h.kind === "file");
    expect(hit.attachment.name).toBe("budget-q3.txt");
    expect(hit.snippet).toContain("<b>tusks</b>");
    expect((await (await get(ctx, "q=tusks&files=0")).json() as any).hits.filter((h: any) => h.kind === "file")).toEqual([]);

    const res = await ctx.fns.procs.http.dispatch({ url: `/api/mobile/v1/agents/${a.id}/attachments/${hit.attachment.id}` });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("walrus tusks 42");
    // Another chat's id does not open this chat's file.
    expect((await ctx.fns.procs.http.dispatch({ url: `/api/mobile/v1/agents/${other.id}/attachments/${hit.attachment.id}` })).status).toBe(404);
});

test("tool output that matches more often does not crowd out person and agent messages", async () => {
    const ctx = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:echo", title: "Busy" });
    for (let i = 0; i < 80; i++) await ctx.fns.session.appendMessage({ id: a.id, message: { role: "tool", content: `narwhal narwhal narwhal log line ${i}`, tool_call_id: `t${i}` } as any });
    await ctx.fns.session.appendMessage({ id: a.id, message: { role: "user", content: "where is the narwhal report?" } });
    const body: any = await (await get(ctx, "q=narwhal&limit=5&files=0")).json();
    expect(body.hits.map((h: any) => h.role)).toEqual(["user"]);
});
