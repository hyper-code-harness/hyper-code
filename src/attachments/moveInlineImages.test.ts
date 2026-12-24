import { beforeEach, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

const at = new Date(2026, 9, 5, 14, 30).getTime();
const png = (n: number) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...Array.from({ length: 300 }, (_, i) => (i * n) % 256)]).toString("base64");
const image = (n: number, more: object = {}) => ({ type: "image", data: png(n), mimeType: "image/png", ...more });
let c: any, agent: any;

beforeEach(async () => {
    c = await mkTestCtx();
    agent = await c.fns.agent.start({ model: "mock:test", title: "Old chat" });
});
// An old turn: the call, then the row that still holds the picture itself.
async function old(id: string, content: any[], path = "/tmp/shots/screen one.png") {
    await c.fns.session.appendMessage({ id: agent.id, message: { role: "assistant", content: "", tool_calls: [{ id, name: "read", args: { path } }] } });
    const row = await c.fns.session.appendMessage({ id: agent.id, message: { role: "tool", tool_call_id: id, content } });
    await c.fns.procs.db.run({ sql: "UPDATE messages SET ts = ? WHERE agent_id = ? AND idx = ?", params: [at, agent.id, row.idx] });
    return Number(row.idx);
}
const stored = async (idx: number) => String((await c.fns.procs.db.select({ sql: "SELECT content FROM messages WHERE agent_id = ? AND idx = ?", params: [agent.id, idx] }))[0].content);
const files = async () => await c.fns.procs.db.select({ sql: "SELECT * FROM attachments WHERE agent_id = ? ORDER BY message_idx", params: [agent.id] }) as any[];

test("a picture leaves the message for a file named by its call and date; the request to the model stays the same", async () => {
    await c.fns.session.appendMessage({ id: agent.id, message: { role: "user", content: "look" } });
    const text = { type: "text", text: "[image: screen]" };
    const idx = await old("c1", [text, image(3, { width: 30, height: 20 }), image(5)]);
    await c.fns.procs.db.run({ sql: "UPDATE agents SET updated_at = 1000 WHERE id = ?", params: [agent.id] });
    await c.fns.session.syncAgentState({ agent });
    const before = (await c.fns.agent.buildLlmRequest({ agent })).messages;

    const r = await c.fns.attachments.moveInlineImages({ agentId: agent.id });
    expect(r).toMatchObject({ busy: false, moved: 1, kept: [], next: null });
    expect(r.freedChars).toBeGreaterThan(0);

    const now = JSON.parse(await stored(idx));
    expect(now.map((p: any) => p.type)).toEqual(["text", "image_ref", "image_ref"]);
    expect(await stored(idx)).not.toContain(png(3));
    const rows = await files();
    expect(rows).toHaveLength(2);
    expect(String(rows[0].blob_key)).toMatch(/^[^/]+-old-chat\/2026-10-05-1430-read-screen-one-[0-9a-f]{8}\.png$/);
    // A live agent picks the edit up, and the model is sent exactly what it was sent before.
    await c.fns.session.syncAgentState({ agent });
    expect(JSON.stringify(agent.messages)).not.toContain(png(3));
    expect((await c.fns.agent.buildLlmRequest({ agent })).messages).toEqual(before);
    expect(Number((await c.fns.procs.db.select({ sql: "SELECT updated_at FROM agents WHERE id = ?", params: [agent.id] }))[0].updated_at)).toBe(1000);
    expect(await c.fns.attachments.moveInlineImages({ agentId: agent.id })).toMatchObject({ moved: 0, next: null });
});

test("a message keeps its picture when the file does not give the same bytes back, or when the row changed meanwhile", async () => {
    const idx = await old("c1", [image(3)]);
    const before = await stored(idx);
    const { path } = c.state.registry.attachments;
    const wrong = `${process.env.TMPDIR ?? "/tmp"}/hyper-wrong-${crypto.randomUUID()}.png`;
    await Bun.write(wrong, "other bytes");
    c.state.registry.attachments.path = async () => wrong;
    const bad = await c.fns.attachments.moveInlineImages({ agentId: agent.id });
    expect(bad.moved).toBe(0);
    expect(bad.kept).toEqual([{ idx, why: "the stored files do not give back the same content" }]);
    expect(await stored(idx)).toBe(before);
    expect(await files()).toEqual([]);

    c.state.registry.attachments.path = path;
    const resolve = c.state.registry.attachments.resolveContent;
    c.state.registry.attachments.resolveContent = async (...args: any[]) => {
        await c.fns.procs.db.run({ sql: "UPDATE messages SET content = 'edited' WHERE agent_id = ? AND idx = ?", params: [agent.id, idx] });
        return await resolve(...args);
    };
    expect((await c.fns.attachments.moveInlineImages({ agentId: agent.id })).kept).toEqual([{ idx, why: "the message changed meanwhile" }]);
    expect(await stored(idx)).toBe("edited");
    expect(await files()).toEqual([]);
});

test("a chat at work is left alone, and a long one is moved page by page past pictures that must stay", async () => {
    const odd = await old("c0", [{ type: "image", data: "AAAA", mimeType: "image/svg+xml" }]);
    const first = await old("c1", [image(3)]), second = await old("c2", [image(5)]);
    const set = (sql: string) => c.fns.procs.db.run({ sql: `UPDATE agents SET ${sql} WHERE id = ?`, params: [agent.id] });
    for (const work of ["run_state = 'running'", "run_state = 'idle', next_run_at = 5"]) {
        await set(work);
        expect(await c.fns.attachments.moveInlineImages({ agentId: agent.id })).toMatchObject({ busy: true, moved: 0, next: odd - 1 });
    }
    await set("run_state = 'idle', next_run_at = NULL");
    const one = await c.fns.attachments.moveInlineImages({ agentId: agent.id, limit: 2 });
    expect(one).toMatchObject({ busy: false, moved: 1, next: first });
    expect(one.kept.map((k: any) => k.idx)).toEqual([odd]);
    expect(await stored(second)).toContain(png(5));
    expect(await c.fns.attachments.moveInlineImages({ agentId: agent.id, limit: 2, after: one.next })).toMatchObject({ moved: 1, next: null });
    expect(await stored(second)).not.toContain(png(5));
});
