import { expect, test } from "bun:test";
import route from "./$route_mobile_v1_agents_$id_messages_POST";

test("native multipart message commits attachments", async () => {
    const calls: any[] = [], events: any[] = [];
    const agent: any = { id: "ab" };
    const ctx: any = { state: { agent: { ab: agent } }, fns: {
        attachments: { saveUploads: async () => [{ ref: { type: "image", source: { type: "url", url: "x" } }, meta: { id: "f", name: "photo.jpg" } }], commitUploads: async (opts: any) => calls.push(["commit", opts]) },
        session: { appendMessage: async () => ({ idx: 4 }), appendEvent: async (o: any) => { events.push(o.event); return { idx: 7 }; }, syncAgentState: async () => {} },
        agent: { getLive: async (o: any) => ctx.state.agent[o.id] ?? null, renderEventHtml: async () => "<p>x</p>", wakeWorker: () => {}, unarchiveOnMessage: async (o: any) => { calls.push(["unarchive", o]); return { unarchived: false }; } },
        auth: { actorId: async () => "u1" },
        procs: { db: { run: async () => ({ changes: 1 }) } },
    } };
    const form = new FormData(); form.set("text", "see image"); form.append("files", new File(["image"], "photo.jpg", { type: "image/jpeg" }));
    const response = await route(ctx, null, { req: new Request("http://localhost/api/mobile/v1/agents/ab/messages", { method: "POST", body: form }), params: { id: "ab" } });
    expect(response.status).toBe(202);
    expect(calls[0]).toEqual(["unarchive", { id: "ab" }]);            // an archived agent is brought back before the turn is stored
    expect(calls[1][1]).toMatchObject({ agentId: "ab", messageIdx: 4 });
    const body: any = await response.json();
    expect(body.attachments).toHaveLength(1);
    expect(events[0].actor).toBe("u1");   // the message is recorded as the signed-in person's
});

test("an Idempotency-Key stores the turn once; a retry answers duplicate", async () => {
    const { mkTestCtx } = await import("../_testCtx.entry");
    const ctx = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:echo" });
    const send = () => route(ctx, null, { req: new Request(`http://localhost/api/mobile/v1/agents/${a.id}/messages`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": "k-1" }, body: JSON.stringify({ text: "hello once", debounceMs: 30000 }) }), params: { id: a.id } });
    const first: any = await (await send()).json();
    const second: any = await (await send()).json();
    expect(first.duplicate).toBeUndefined();
    expect(second).toMatchObject({ ok: true, duplicate: true, messageIdx: first.messageIdx });
    const msgs = await ctx.fns.session.getMessages({ id: a.id });
    expect(msgs.filter((m: any) => m.role === "user" && m.content === "hello once")).toHaveLength(1);
});

// cfux (2026-12): an automatic retry scheduled days ahead must not hold a new message.
test("a message runs after its debounce even when an automatic retry is scheduled days later", async () => {
    const { mkTestCtx } = await import("../_testCtx.entry");
    const ctx = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:echo" });
    await ctx.fns.procs.db.run({ sql: "UPDATE agents SET next_run_at = ? WHERE id = ?", params: [Date.now() + 5 * 86_400_000, a.id] });
    const res = await route(ctx, null, { req: new Request(`http://localhost/api/mobile/v1/agents/${a.id}/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "still there?", debounceMs: 0 }) }), params: { id: a.id } });
    const body: any = await res.json();
    expect(res.status).toBe(202);
    const row: any = (await ctx.fns.procs.db.select({ sql: "SELECT next_run_at FROM agents WHERE id = ?", params: [a.id] }))[0];
    expect(Number(row.next_run_at)).toBe(body.sendAt);
});
