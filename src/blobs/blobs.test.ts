import { expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { mkTestCtx } from "../_testCtx.entry";

const now = new Date(2026, 11, 23, 14, 35).getTime();
const bytes = new TextEncoder().encode("hello");

test("a file lies in its agent's folder under a readable name, and the folder survives a rename of the chat", async () => {
    const ctx: any = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "mock:test", title: "My Health: анализы" });
    const a = await ctx.fns.blobs.put({ bytes, name: "Blood test.PDF", agentId: agent.id, now });
    expect(a.key).toBe(`${agent.id}-my-health-анализы/2026-12-23-1435-blood-test-${a.hash.slice(0, 8)}.pdf`);
    expect(a.path).toBe(join(ctx.env.HYPER_HOME, "blobs", a.key));
    expect(await Bun.file(a.path).text()).toBe("hello");
    await ctx.fns.procs.db.run({ sql: "UPDATE agents SET title = 'Other' WHERE id = ?", params: [agent.id] });
    const b = await ctx.fns.blobs.put({ bytes: new Uint8Array([1]), name: "image.png", agentId: agent.id, now });
    expect(b.key.split("/")[0]).toBe(a.key.split("/")[0]);
    expect(await readdir(join(ctx.env.HYPER_HOME, "blobs"))).toHaveLength(1);
});

test("two different image.png of one minute do not collide; the same one again is one file, and a taken name is never replaced", async () => {
    const ctx: any = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "mock:test", title: "pics" });
    const put = (b: Uint8Array) => ctx.fns.blobs.put({ bytes: b, name: "image.png", agentId: agent.id, now });
    const a = await put(bytes);
    expect((await put(new Uint8Array([1, 2]))).key).not.toBe(a.key);
    expect(await put(bytes)).toEqual(a);
    expect(await readdir(join(ctx.env.HYPER_HOME, "blobs", `${agent.id}-pics`))).toHaveLength(2);
    await Bun.write(a.path, "other");
    const again = await put(bytes);
    expect(again.key).toContain(a.hash);
    expect(await Bun.file(again.path).text()).toBe("hello");
    expect(await Bun.file(a.path).text()).toBe("other");
    const same = await Promise.all(Array.from({ length: 6 }, () => put(new Uint8Array([7, 7]))));
    expect(new Set(same.map(x => x.key)).size).toBe(1);
});

test("a name cannot lead out of the folder, and a file without an agent goes to shared", async () => {
    const ctx: any = await mkTestCtx();
    const a = await ctx.fns.blobs.put({ bytes, name: "../../etc/passwd", ext: "../x", agentId: "../up", now });
    expect(a.key).toBe(`up/2026-12-23-1435-etc-passwd-${a.hash.slice(0, 8)}.bin`);
    expect((await ctx.fns.blobs.put({ bytes, now })).key).toBe(`shared/2026-12-23-1435-file-${a.hash.slice(0, 8)}.bin`);
});

// 2026-12: a test cleaned up "its" uploads in the real folder of the checkout and all 408 files of the chats were gone.
test("an upload in a test stays in the test's own home, never in the checkout", async () => {
    const ctx: any = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    const [up] = await ctx.fns.attachments.saveUploads({ agentId: agent.id, files: [new File(["note"], "note.md", { type: "text/markdown" })] });
    const path = String(up.pending.storagePath);
    expect(path.startsWith(resolve(ctx.env.HYPER_HOME) + "/")).toBe(true);
    expect(path).toMatch(/-note-[0-9a-f]{8}\.md$/);
    expect(await Bun.file(path).text()).toBe("note");
});
