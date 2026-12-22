import { beforeEach, expect, test } from "bun:test";
import { mkTestCtx } from "../../../../src/_testCtx.entry";

let c: any;
let host: any;
let opened: string[];

beforeEach(async () => {
    c = await mkTestCtx({ env: { PROCS_PLUGINS: "./plugins" } });
    c.state.registry.ui.notify = async () => {};
    opened = [];
    c.state.registry.ui.openAgent = async (_c: any, _s: any, o: any) => { opened.push(o.agentId); };
    host = await c.fns.agent.start({ model: "mock:test", title: "Main chat" });
    host.scratchpad.mockLLM = { userText: "beta is the second Greek letter", defaultText: "beta is the second Greek letter" };
    await c.fns.session.updateScratchpad({ id: host.id, scratchpad: host.scratchpad });
    await c.fns.session.appendMessage({ id: host.id, message: { role: "user", content: "first question" } });
    await c.fns.session.appendMessage({ id: host.id, message: { role: "assistant", content: "first answer with beta gamma" } });
    await c.fns.session.plan({ agent: host, title: "Main work", tasks: [{ id: "a", title: "Do the main thing" }] });
});

const row = async (id: string) => (await c.fns.procs.db.select({ sql: "SELECT visibility, parent_id, archived_at, run_state, title, scratchpad FROM agents WHERE id = ?", params: [id] }))[0] as any;
const messages = async (id: string) => await c.fns.procs.db.select({ sql: "SELECT idx, role, content FROM messages WHERE agent_id = ? ORDER BY idx", params: [id] }) as any[];
const btw = async (id: string) => (await c.fns.session.getEvents({ id })).filter((e: any) => e.type === "btw");

test("/btw answers in a hidden fork, shows the answer as a block in the main chat only, then archives the fork", async () => {
    const before = await messages(host.id);
    const out = await c.fns.side.ask({ agentId: host.id, question: "what does beta mean?", wait: true });
    expect(out.hostId).toBe(host.id);
    const side = await row(out.sideId);
    expect(side.visibility).toBe("hidden");
    expect(side.parent_id).toBe(host.id);
    expect(side.archived_at).not.toBeNull();                  // archived right after it answered
    expect(side.run_state).toBe("idle");
    expect(JSON.parse(side.scratchpad).plan).toBeUndefined(); // the fork never runs the host's plan
    expect(await messages(host.id)).toEqual(before);           // nothing in the main agent's context
    const [ev] = await btw(host.id);
    expect(ev).toMatchObject({ sideId: out.sideId, question: "what does beta mean?", status: "done" });
    expect(ev.answer).toBe("beta is the second Greek letter");
    const html = await c.fns.agent.renderEventHtml({ event: ev, agentId: host.id });
    expect(html).toContain("what does beta mean?");
    expect(html).toContain("second Greek letter");
    expect(html).toContain('data-action="btw-continue"');
    expect(html).toContain('data-action="btw-send"');
});

test("/btw and Ask aside go through the chat primitives and never write a message to the main chat", async () => {
    const r = await c.fns.agent.submitMessage({ agentId: host.id, text: "/btw is gamma greek?", debounceMs: 0 });
    expect(r.messageIdx).toBe(-1);
    const empty = await c.fns.agent.submitMessage({ agentId: host.id, text: "/btw", debounceMs: 0 });
    expect(empty.messageIdx).toBe(-1);
    expect(c.fns.chat.listActions({ kind: "selection" }).map((a: any) => a.id)).toEqual(["quote", "side.aside"]);
    await c.fns.chat.runAction({ kind: "selection", id: "side.aside", agentId: host.id, messageIdx: 1, text: "beta gamma", requestId: "r1" });
    for (let i = 0; i < 100 && (await btw(host.id)).some((e: any) => e.status === "pending"); i++) await Bun.sleep(20);
    const events = await btw(host.id);
    expect(events.map((e: any) => e.question)).toEqual(["is gamma greek?", "Explain this."]);
    expect(events[1].quote).toBe("beta gamma");
    expect(events.every((e: any) => e.status === "done")).toBe(true);
    expect((await messages(host.id)).length).toBe(2);
});

test("Continue in chat makes the fork a visible chat; Send to agent hands question and answer to the main chat", async () => {
    const out = await c.fns.side.ask({ agentId: host.id, question: "what does beta mean?", wait: true });
    const res = await c.fns.procs.http.dispatch({ method: "POST", url: "/side/continue", body: new URLSearchParams({ sideId: out.sideId }), headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(res.status).toBe(204);
    expect(res.headers.get("HX-Redirect")).toBe(`/agent/${out.sideId}`);
    const side = await row(out.sideId);
    expect(side.archived_at).toBeNull();
    expect(side.visibility).toBe("nav");
    expect(side.title).toBe("what does beta mean?");
    const sent = await c.fns.procs.http.dispatch({ method: "POST", url: "/side/send", body: new URLSearchParams({ sideId: out.sideId }), headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(sent.status).toBe(204);
    const last = (await messages(host.id)).at(-1);
    expect(last.role).toBe("user");
    expect(last.content).toContain("I asked aside");
    expect(last.content).toContain("what does beta mean?");
    const bad = await c.fns.procs.http.dispatch({ method: "POST", url: "/side/continue", body: new URLSearchParams({ sideId: host.id }), headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(bad.status).toBe(404);
});

test("/fork branches the chat into a visible chat and opens it", async () => {
    const r = await c.fns.agent.submitMessage({ agentId: host.id, text: "/fork Try another way", debounceMs: 0 });
    expect(r.messageIdx).toBe(-1);
    expect(opened.length).toBe(1);
    const fork = await row(opened[0]);
    expect(fork.parent_id).toBe(host.id);
    expect(fork.visibility).toBe("nav");
    expect(fork.title).toBe("Try another way");
    expect(JSON.parse(fork.scratchpad).plan).toBeUndefined();
});

test("a pending btw card is a live region of its own; the block route serves the answered card", async () => {
    const pending = { type: "btw", sideId: "s1", question: "q?", status: "pending", idx: 7, ts: Date.now() };
    const html = await c.fns.agent.renderEventHtml({ event: pending, agentId: host.id });
    expect(html).toContain('data-live-topic="btw:s1"');
    expect(html).toContain(`/side/block?agentId=${host.id}&amp;idx=7`);
    const out = await c.fns.side.ask({ agentId: host.id, question: "what does beta mean?", wait: true });
    const res = await c.fns.procs.http.dispatch({ method: "GET", url: `/side/block?agentId=${host.id}&idx=${out.eventIdx}` });
    expect(res.status).toBe(200);
    const card = await res.text();
    expect(card).toContain("second Greek letter");
    expect(card).not.toContain("data-live-topic");
    expect((await c.fns.procs.http.dispatch({ method: "GET", url: `/side/block?agentId=${host.id}&idx=${out.eventIdx + 50}` })).status).toBe(404);
});
