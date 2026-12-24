import { beforeEach, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

const png = (n: number) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...Array.from({ length: 300 }, (_, i) => (i * n) % 256)]).toString("base64");
let c: any;
beforeEach(async () => { c = await mkTestCtx(); });

async function chat(title: string, pictures: number, set = "") {
    const agent = await c.fns.agent.start({ model: "mock:test", title });
    for (let i = 0; i < pictures; i++) {
        await c.fns.session.appendMessage({ id: agent.id, message: { role: "assistant", content: "", tool_calls: [{ id: `c${i}`, name: "read", args: { path: `/tmp/${i}.png` } }] } });
        await c.fns.session.appendMessage({ id: agent.id, message: { role: "tool", tool_call_id: `c${i}`, content: [{ type: "image", data: png(i + 3), mimeType: "image/png" }] } });
    }
    if (set) await c.fns.procs.db.run({ sql: `UPDATE agents SET ${set} WHERE id = ?`, params: [agent.id] });
    return String(agent.id);
}
const inline = async (id: string) => Number((await c.fns.procs.db.select({ sql: `SELECT count(*) AS n FROM messages WHERE agent_id = ? AND content LIKE '%"type":"image"%'`, params: [id] }))[0].n);

test("one call moves every chat, also a long one and an archived one still marked as queued; a second run finds nothing", async () => {
    const long = await chat("long", 7), queued = await chat("archived", 1, "archived_at = 5, next_run_at = 5"), empty = await chat("empty", 0);
    const r = await c.fns.attachments.moveAllInlineImages({ wait: true });
    expect(r).toMatchObject({ state: "done", chats: 2, chatsDone: 2, moved: 8, kept: [], busy: [], failed: [], files: { checked: 8, missing: 0, wrong: 0 }, error: null });
    expect([await inline(long), await inline(queued), await inline(empty)]).toEqual([0, 0, 0]);
    expect(await c.fns.attachments.moveAllInlineImages({ wait: true })).toMatchObject({ state: "done", chats: 0, moved: 0, files: { checked: 8 } });
});

test("a chat at work is tried again; one that never rests is reported and stays as it was", async () => {
    const soon = await chat("soon", 1, "run_state = 'running'"), never = await chat("never", 1, "next_run_at = 5");
    const move = c.state.registry.attachments.moveInlineImages;
    let seen = 0;
    c.state.registry.attachments.moveInlineImages = async (...args: any[]) => {
        const r = await move(...args);
        if (args[2].agentId === soon && r.busy && ++seen === 1) await c.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'idle' WHERE id = ?", params: [soon] });
        return r;
    };
    const r = await c.fns.attachments.moveAllInlineImages({ wait: true, rounds: 3, pauseMs: 1 });
    expect(r).toMatchObject({ state: "done", chats: 2, chatsDone: 1, moved: 1, busy: [never] });
    expect([await inline(soon), await inline(never)]).toEqual([0, 1]);
});

test("the call answers at once, a second one does not start a second move, and a lost file is an error", async () => {
    expect(await c.fns.attachments.moveAllInlineImages({ start: false })).toBeNull();
    await chat("one", 1);
    const move = c.state.registry.attachments.moveInlineImages;
    let release = () => {}, calls = 0;
    const gate = new Promise<void>(done => { release = done; });
    c.state.registry.attachments.moveInlineImages = async (...args: any[]) => { calls++; await gate; return await move(...args); };
    expect(await c.fns.attachments.moveAllInlineImages({})).toMatchObject({ state: "running", moved: 0 });
    expect(await c.fns.attachments.moveAllInlineImages({})).toMatchObject({ state: "running" });
    release();
    expect(await c.fns.attachments.moveAllInlineImages({ start: false, wait: true })).toMatchObject({ state: "done", moved: 1 });
    expect(calls).toBe(1);

    const [row] = await c.fns.procs.db.select({ sql: "SELECT blob_key, storage_path FROM attachments WHERE kind = 'tool'", params: [] });
    await Bun.file(await c.fns.attachments.path({ row })).delete();
    expect(await c.fns.attachments.moveAllInlineImages({ wait: true })).toMatchObject({ state: "failed", files: { checked: 1, missing: 1 }, error: "1 picture files are missing and 0 have other bytes" });
});
