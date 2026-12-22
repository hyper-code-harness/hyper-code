import { beforeEach, expect, test } from "bun:test";
import { mkTestCtx } from "../../../../src/_testCtx.entry";

let c: any;
let host: any;

beforeEach(async () => {
    c = await mkTestCtx({ env: { PROCS_PLUGINS: "./plugins" } });
    c.state.registry.ui.notify = async () => {};
    host = await c.fns.agent.start({ model: "mock:test", title: "Main chat" });
    await c.fns.session.appendMessage({ id: host.id, message: { role: "user", content: "first question" } });
    await c.fns.session.appendMessage({ id: host.id, message: { role: "assistant", content: "first answer with beta gamma" } });
    await c.fns.session.plan({ agent: host, title: "Main work", tasks: [{ id: "a", title: "Do the main thing" }] });
});

const row = async (id: string) => (await c.fns.procs.db.select({ sql: "SELECT visibility, parent_id, next_run_at, scratchpad FROM agents WHERE id = ?", params: [id] }))[0] as any;
const messages = async (id: string) => await c.fns.procs.db.select({ sql: "SELECT idx, role, content, message_type, excluded_from_cursor FROM messages WHERE agent_id = ? ORDER BY idx", params: [id] }) as any[];
const tabs = async (agentId: string) => await c.fns.canvas.list({ agentId });

test("a side question runs in a hidden fork on the host's canvas and leaves the main chat and its plan alone", async () => {
    const before = await messages(host.id);
    const out = await c.fns.side.start({ agentId: host.id, question: "what does beta mean?" });
    expect(out.hostId).toBe(host.id);
    expect(out.sent).toBe(true);
    const side = await row(out.sideId);
    expect(side.visibility).toBe("hidden");
    expect(side.parent_id).toBe(host.id);
    const pad = JSON.parse(side.scratchpad);
    expect(pad.side.hostId).toBe(host.id);
    expect(pad.plan).toBeUndefined();                        // the fork does not run the host's plan
    expect(side.next_run_at).not.toBeNull();                  // the question is queued for the side chat
    const own = (await messages(out.sideId)).filter((m: any) => m.role === "user");
    expect(own.at(-1).content).toBe("what does beta mean?");
    expect(await messages(host.id)).toEqual(before);           // nothing written to the main chat
    expect((await row(host.id)).next_run_at).toBeNull();
    const tab = (await tabs(host.id)).find((t: any) => t.kind === "side.chat");
    expect(tab.args).toEqual({ sideId: out.sideId });
    expect(tab.title).toBe("Side: what does beta mean?");
});

test("a side chat started from inside a side chat opens beside the same host", async () => {
    const first = await c.fns.side.start({ agentId: host.id, question: "one" });
    const second = await c.fns.side.start({ agentId: first.sideId, question: "two" });
    expect(second.hostId).toBe(host.id);
    expect((await row(second.sideId)).parent_id).toBe(first.sideId);
    expect((await tabs(first.sideId)).length).toBe(0);
    expect((await tabs(host.id)).filter((t: any) => t.kind === "side.chat").map((t: any) => t.args.sideId).sort()).toEqual([first.sideId, second.sideId].sort());
    expect((await c.fns.side.list({ agentId: host.id })).map((s: any) => s.id)).toEqual([second.sideId, first.sideId]);
});

test("a quote without a question waits as context and starts no turn", async () => {
    const out = await c.fns.side.start({ agentId: host.id, quote: "beta gamma\n\ndelta", messageIdx: 1 });
    expect(out.sent).toBe(false);
    expect((await row(out.sideId)).next_run_at).toBeNull();
    const last = (await messages(out.sideId)).at(-1);
    expect(last.message_type).toBe("side_quote");
    expect(Number(last.excluded_from_cursor)).toBe(1);
    expect(last.content).toBe("Quoted from the main chat:\n\n> beta gamma\n>\n> delta");
    expect(JSON.parse((await row(out.sideId)).scratchpad).side).toMatchObject({ hostId: host.id, quote: "beta gamma\n\ndelta", messageIdx: 1 });
});

test("/side and /btw open a side chat instead of sending to the main chat; the selection button quotes", async () => {
    const before = (await messages(host.id)).length;
    const r1 = await c.fns.agent.submitMessage({ agentId: host.id, text: "/side why so slow?", requestId: "r1" });
    expect(r1.messageIdx).toBe(-1);
    const r2 = await c.fns.agent.submitMessage({ agentId: host.id, text: "/btw", requestId: "r2" });
    expect(r2.messageIdx).toBe(-1);
    expect((await messages(host.id)).length).toBe(before);
    const sides = await c.fns.side.list({ agentId: host.id });
    expect(sides.length).toBe(2);
    expect(sides.map((s: any) => s.title)).toContain("Side: why so slow?");

    const ran = await c.fns.chat.runAction({ kind: "selection", id: "side.aside", agentId: host.id, messageIdx: 1, text: "beta gamma", requestId: "s1" });
    expect(ran.error).toBeNull();
    const latest = (await c.fns.side.list({ agentId: host.id }))[0];
    expect(latest.quote).toBe("beta gamma");
    expect(c.fns.chat.listActions({ kind: "selection" }).map((a: any) => a.id)).toEqual(["quote", "side.aside"]);
});

test("the panel card lists side chats and reopens one; the canvas refuses what is not this host's side chat", async () => {
    const out = await c.fns.side.start({ agentId: host.id, question: "q" });
    const card = c.state.chat.parts["side.sides"];
    const rows = await card.render(c, null, { agent: await c.fns.agent.getLive({ id: host.id }), parent: null, inheritedCount: 0 });
    expect(rows[0]).toMatchObject({ label: "Side: q", post: "/side/open", vals: { agentId: host.id, sideId: out.sideId } });
    expect(rows.at(-1)).toMatchObject({ label: "New side chat", vals: { agentId: host.id } });

    await c.fns.canvas.close({ itemId: (await tabs(host.id))[0].id, agentId: host.id });
    const reopen = await c.fns.procs.http.dispatch({ method: "POST", url: "/side/open", body: new URLSearchParams({ agentId: host.id, sideId: out.sideId }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(reopen.status).toBe(204);
    expect((await tabs(host.id)).some((t: any) => t.args.sideId === out.sideId)).toBe(true);
    const notSide = await c.fns.procs.http.dispatch({ method: "POST", url: "/side/open", body: new URLSearchParams({ agentId: host.id, sideId: host.id }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(notSide.status).toBe(404);

    const other = await c.fns.agent.start({ model: "mock:test", title: "Other" });
    await expect(c.fns.canvas.show({ agentId: other.id, kind: "side.chat", args: { sideId: out.sideId } })).rejects.toThrow("belongs to another chat");
    await expect(c.fns.canvas.show({ agentId: host.id, kind: "side.chat", args: { sideId: other.id } })).rejects.toThrow("is not a side chat");
});
