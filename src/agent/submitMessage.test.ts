import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

describe("agent.submitMessage", () => {
    test("stores the turn, shows only what the person typed, gives the model the context, and schedules the agent", async () => {
        const ctx: any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "mock:test", title: "submit" });
        const before = Date.now();
        const out = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "  make it bold  ", context: '<design-target id="a.b"/>', caption: "Design › Board › Row <1>", captionTitle: "designs/x/a.ts · a.b", debounceMs: 0 });
        expect(out).toMatchObject({ duplicate: false, attachments: [] });
        expect(out.sendAt).toBeGreaterThanOrEqual(before);
        const messages = (await ctx.fns.session.getMessages({ id: agent.id })).filter((m: any) => m.role === "user");
        expect(messages.map((m: any) => m.content)).toEqual(['make it bold\n\n<design-target id="a.b"/>']);
        const events = (await ctx.fns.session.getEvents({ id: agent.id })).filter((e: any) => e.type === "user");
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ text: "make it bold", caption: "Design › Board › Row <1>", captionTitle: "designs/x/a.ts · a.b", messageIdx: out.messageIdx });
        expect(events[0].html).toBeUndefined();                           // events keep data; the chat draws them on read
        const bubble = await ctx.fns.agent.renderEventHtml({ event: events[0], agentId: agent.id });
        expect(bubble).toContain(">make it bold<");
        expect(bubble).toContain('<div class="w-msg-caption" data-no-copy title="designs/x/a.ts · a.b">Design › Board › Row &lt;1&gt;</div>');
        expect(bubble).not.toContain("design-target");
        const row = (await ctx.fns.procs.db.select({ sql: "SELECT next_run_at FROM agents WHERE id = ?", params: [agent.id] }))[0];
        expect(Number(row.next_run_at)).toBeGreaterThanOrEqual(before);
    });

    // cfux (2026-12): a provider Retry-After of five days became the agent's queue date,
    // and every new message kept it, because the schedule only ever moved later.
    test("a new message runs after its debounce even when an automatic retry is scheduled days later", async () => {
        const ctx: any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "mock:test", title: "submit" });
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET next_run_at = ? WHERE id = ?", params: [Date.now() + 5 * 86_400_000, agent.id] });
        const due = async () => Number((await ctx.fns.procs.db.select({ sql: "SELECT next_run_at FROM agents WHERE id = ?", params: [agent.id] }))[0].next_run_at);

        const first = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "are you there?", debounceMs: 0 });
        expect(await due()).toBe(first.sendAt);
        expect(first.queued).toBe(false);
        // A second message arriving while the first is already scheduled queues instead of coalescing or delaying the first turn.
        const second = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "hello?", debounceMs: 60_000 });
        expect(second.queued).toBe(true);
        expect(second.queueItemId).toBeTruthy();
        expect(await due()).toBe(first.sendAt);
        expect((await ctx.fns.agent.claimPendingTurn({ now: first.sendAt }))?.id).toBe(agent.id);
        expect((await ctx.fns.agent.listQueuedMessages({ agentId: agent.id })).map((q: any) => q.text)).toEqual(["hello?"]);
    });

    test("a retry with the same request id stores nothing twice; empty input and an unknown agent are refused", async () => {
        const ctx: any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "mock:test", title: "submit" });
        const first = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "once", requestId: "r-1" });
        const second = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "once", requestId: "r-1" });
        expect(second).toMatchObject({ messageIdx: first.messageIdx, duplicate: true, sendAt: null, attachments: [] });
        expect((await ctx.fns.session.getMessages({ id: agent.id })).filter((m: any) => m.role === "user")).toHaveLength(1);
        expect((await ctx.fns.session.getEvents({ id: agent.id })).filter((e: any) => e.type === "user")).toHaveLength(1);
        await expect(ctx.fns.agent.submitMessage({ agentId: agent.id, text: "   " })).rejects.toMatchObject({ message: "empty input", code: "bad_input" });
        // context alone is not a message: a person has to say something
        await expect(ctx.fns.agent.submitMessage({ agentId: agent.id, context: "<x/>" })).rejects.toMatchObject({ code: "bad_input" });
        await expect(ctx.fns.agent.submitMessage({ agentId: "no-such-agent", text: "hi" })).rejects.toMatchObject({ message: "agent not found", code: "not_found" });
    });

    test("the chat form is the same pipeline, and text typed into the chat is never read as a form's context", async () => {
        const ctx: any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "mock:test", title: "typed" });
        const typed = 'fix it\n\nCanvas target: {"itemId":1,"id":"a.b","label":"Row","design":"D","board":"B","file":"x.ts"}';
        const res: Response = await ctx.fns.agent.acceptMessage({ req: new Request(`http://localhost/agent/${agent.id}?debounceSeconds=0`, { method: "POST", headers: { "content-type": "text/plain" }, body: typed }), params: { id: agent.id } });
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ ok: true });
        const event = (await ctx.fns.session.getEvents({ id: agent.id })).find((e: any) => e.type === "user");
        expect(event.text).toBe(typed);
        expect(event.caption).toBeUndefined();
        expect(await ctx.fns.agent.renderEventHtml({ event, agentId: agent.id })).not.toContain("w-msg-caption");
        expect((await ctx.fns.session.getMessages({ id: agent.id })).find((m: any) => m.role === "user").content).toBe(typed);
        expect((await ctx.fns.agent.acceptMessage({ req: new Request(`http://localhost/agent/${agent.id}`, { method: "POST", body: "  " }), params: { id: agent.id } })).status).toBe(400);
        expect((await ctx.fns.agent.acceptMessage({ req: new Request("http://localhost/agent/nope", { method: "POST", body: "hi" }), params: { id: "nope" } })).status).toBe(404);
    });
});
