import { beforeEach, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

let c: any;
let runs: any[];

async function register(kind: "selection" | "messageaction", name: string, def: any, moduleDir = "plugin") {
    await c.fns.chat.registerActions({ kind, entries: [{ rel: `${moduleDir}/$${kind}_${name}.ts`, name, moduleDir, mod: { default: def } }] });
}

beforeEach(async () => {
    c = await mkTestCtx();
    runs = [];
});

test("the built-in Quote turns selected lines into a quote in the message box", async () => {
    const agent = await c.fns.agent.start({ model: "mock:test" });
    const { result, error } = await c.fns.chat.runAction({ kind: "selection", id: "quote", agentId: agent.id, messageIdx: 3, text: "first line\n\nsecond" });
    expect(error).toBeNull();
    expect(result.composer?.insert).toBe("> first line\n>\n> second\n\n");
});

test("selection and message actions are listed by order, message actions by role", async () => {
    await register("selection", "aside", { label: "Ask aside", icon: "chat-circle", order: 50, run: async () => ({}) });
    await register("messageaction", "pin", { label: "Pin", icon: "push-pin", order: 20, run: async () => ({}) });
    await register("messageaction", "reply", { label: "Reply", order: 10, roles: ["agent"], run: async () => ({}) });
    expect(c.fns.chat.listActions({ kind: "selection" }).map((a: any) => a.id)).toEqual(["quote", "plugin.aside"]);
    expect(c.fns.chat.listActions({ kind: "messageaction", role: "agent" }).map((a: any) => a.id)).toEqual(["plugin.reply", "plugin.pin"]);
    expect(c.fns.chat.listActions({ kind: "messageaction", role: "user" }).map((a: any) => a.id)).toEqual(["plugin.pin"]);
});

test("bad declarations are refused", async () => {
    await expect(register("selection", "Bad Name", { label: "x", run: async () => ({}) })).rejects.toThrow();
    await expect(register("selection", "nolabel", { run: async () => ({}) })).rejects.toThrow();
    await expect(register("messageaction", "roles", { label: "x", roles: ["robot"], run: async () => ({}) })).rejects.toThrow();
});

test("a message action reads the message text, runs once per request id and reports a failure", async () => {
    const agent = await c.fns.agent.start({ model: "mock:test" });
    const row = await c.fns.session.appendMessage({ id: agent.id, message: { role: "assistant", content: "the answer" } });
    await register("messageaction", "keep", { label: "Keep", run: async (_c: any, _s: any, input: any) => { runs.push(input); return { clipboard: input.text.toUpperCase() }; } });
    await register("messageaction", "boom", { label: "Boom", run: async () => { throw new Error("broken"); } });
    const first = await c.fns.chat.runAction({ kind: "messageaction", id: "plugin.keep", agentId: agent.id, messageIdx: row.idx, requestId: "r1" });
    const again = await c.fns.chat.runAction({ kind: "messageaction", id: "plugin.keep", agentId: agent.id, messageIdx: row.idx, requestId: "r1" });
    expect(first.result.clipboard).toBe("THE ANSWER");
    expect(again.result.clipboard).toBe("THE ANSWER");
    expect(runs.length).toBe(1);
    expect(runs[0]).toMatchObject({ kind: "messageaction", agentId: agent.id, messageIdx: row.idx, text: "the answer" });
    const failed = await c.fns.chat.runAction({ kind: "messageaction", id: "plugin.boom", agentId: agent.id, messageIdx: row.idx });
    expect(failed.error).toContain("broken");
    await expect(c.fns.chat.runAction({ kind: "selection", id: "nope", agentId: agent.id, messageIdx: 0 })).rejects.toThrow();
});

test("POST /chat/action answers with events for the chat tab; a failure becomes a red toast", async () => {
    const agent = await c.fns.agent.start({ model: "mock:test" });
    await register("selection", "boom", { label: "Boom", run: async () => { throw new Error("nope"); } });
    const post = (fields: Record<string, string>) => c.fns.procs.http.dispatch({
        method: "POST", url: "/chat/action",
        headers: { "content-type": "application/x-www-form-urlencoded", "hx-request": "true" },
        body: new URLSearchParams(fields).toString(),
    });
    const ok = await post({ kind: "selection", id: "quote", agentId: agent.id, messageIdx: "2", text: "hi", requestId: "q1" });
    expect(ok.status).toBe(200);
    const trigger = JSON.parse(ok.headers.get("hx-trigger") ?? "{}");
    expect(trigger["hyper-chat-action"]).toMatchObject({ agentId: agent.id, composer: { insert: "> hi\n\n" } });
    const bad = await post({ kind: "selection", id: "plugin.boom", agentId: agent.id, messageIdx: "2", text: "hi" });
    expect(JSON.parse(bad.headers.get("hx-trigger") ?? "{}")["hyper-toast"]).toMatchObject({ level: "error" });
});

test("the chat page carries the selection toolbar; message menus carry plugin items between Copy and Delete", async () => {
    const agent = await c.fns.agent.start({ model: "mock:test" });
    const panel = c.fns.chat.selectionPanel({ agentId: agent.id });
    expect(panel).toContain('data-chat-selection');
    expect(panel).toContain('value="quote"');
    await register("messageaction", "pin", { label: "Pin it", icon: "push-pin", run: async () => ({}) });
    const html = await c.fns.agent.renderEventHtml({ event: { type: "assistant", html: "<p>hi</p>", text: "hi", messageIdx: 4 }, agentId: agent.id });
    const copy = html.indexOf("Copy text"), pin = html.indexOf("Pin it"), del = html.indexOf("Delete message");
    expect(copy).toBeGreaterThan(-1);
    expect(pin).toBeGreaterThan(copy);
    expect(del).toBeGreaterThan(pin);
    expect(html).toContain("plugin.pin");
});
