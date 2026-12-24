import { expect, test } from "bun:test";
import { lstat, mkdir, mkdtemp, readdir, rename, symlink, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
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

test("an attached file is found by its key after the Hyper home moves; a row from before the key still opens by its path", async () => {
    const ctx: any = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "mock:test", title: "notes" });
    const uploads = await ctx.fns.attachments.saveUploads({ agentId: agent.id, files: [new File(["new one"], "new.md", { type: "text/markdown" }), new File(["old one"], "old.md", { type: "text/markdown" })] });
    await ctx.fns.attachments.commitUploads({ agentId: agent.id, messageIdx: 0, uploads });
    const [fresh, old] = uploads;
    const rows = await ctx.fns.procs.db.select({ sql: "SELECT id, blob_key, storage_path FROM attachments WHERE agent_id = ?", params: [agent.id] }) as any[];
    const row = rows.find(r => r.id === fresh.ref.attachmentId);
    expect(String(row.blob_key)).toMatch(new RegExp(`^${agent.id}-notes/.*-new-[0-9a-f]{8}\\.md$`));
    expect(await ctx.fns.blobs.path({ key: row.blob_key })).toBe(String(row.storage_path));
    // The second row is as rows were before the key existed, and its file lies outside the blob folder.
    const elsewhere = join(await mkdtemp(join(tmpdir(), "hyper-old-uploads-")), "0123abcd.bin");
    await Bun.write(elsewhere, "old one");
    await ctx.fns.procs.db.run({ sql: "UPDATE attachments SET blob_key = NULL, storage_path = ? WHERE id = ?", params: [elsewhere, old.ref.attachmentId] });

    // The whole home moves: another folder, the same database.
    const before = ctx.env.HYPER_HOME, moved = await mkdtemp(join(tmpdir(), "hyper-home-moved-"));
    await rename(join(before, "blobs"), join(moved, "blobs"));
    ctx.env.HYPER_HOME = moved;
    const [sent] = await ctx.fns.attachments.resolveContent({ messages: [{ role: "user", content: [fresh.ref, old.ref] }] });
    expect(sent.content[0].text).toContain(`Local path: ${join(moved, "blobs", String(row.blob_key))}]`);
    expect(sent.content[0].text).toEndWith("new one");
    expect(sent.content[1].text).toContain(`Local path: ${elsewhere}]`);
    expect(sent.content[1].text).toEndWith("old one");
    const served = await ctx.fns.attachments.response({ id: fresh.ref.attachmentId, agentId: agent.id });
    expect(served.status).toBe(200);
    expect(await served.text()).toBe("new one");
    expect(await (await ctx.fns.attachments.response({ id: old.ref.attachmentId, agentId: agent.id })).text()).toBe("old one");
});

test("a blob key cannot lead out of the blob folder", async () => {
    const ctx: any = await mkTestCtx();
    for (const key of ["", "/etc/passwd", "../x", "a/../../x", "a//b", "a/./b", "a\\b"]) await expect(ctx.fns.blobs.path({ key })).rejects.toThrow("not a blob key");
    expect(await ctx.fns.blobs.path({ key: "ab-chat/2026-12-23-1435-x-01234567.png" })).toBe(join(ctx.env.HYPER_HOME, "blobs", "ab-chat/2026-12-23-1435-x-01234567.png"));
    await ctx.fns.procs.db.run({ sql: "INSERT INTO attachments(id,agent_id,message_idx,blob_hash,storage_path,blob_key,original_name,mime_type,size_bytes,kind,created_at) VALUES ('bad','ab',0,'h','/nowhere','../../etc/passwd','p','text/plain',1,'file',1)", params: [] });
    const [sent] = await ctx.fns.attachments.resolveContent({ messages: [{ role: "user", content: [{ type: "document_ref", attachmentId: "bad", fileName: "p", mimeType: "text/plain", size: 1 }] }] });
    expect(sent.content[0].text).toBe("[Attachment unavailable: p]");
});

test("a file given by path is copied, not read into memory by the caller, and the original stays", async () => {
    const ctx: any = await mkTestCtx();
    const source = join(ctx.env.HYPER_HOME, "big.bin");
    await Bun.write(source, "hello");
    const a = await ctx.fns.blobs.put({ path: source, name: "big.bin", now });
    expect(a).toMatchObject({ key: `shared/2026-12-23-1435-big-${a.hash.slice(0, 8)}.bin`, size: 5 });
    expect(a.hash).toBe((await ctx.fns.blobs.put({ bytes, name: "big.bin", now })).hash);
    expect(await Bun.file(a.path).text()).toBe("hello");
    expect(await Bun.file(source).text()).toBe("hello");
    await expect(ctx.fns.blobs.put({ path: ctx.env.HYPER_HOME, name: "x" })).rejects.toThrow("not a file");
    await expect(ctx.fns.blobs.put({ name: "x" })).rejects.toThrow("either bytes or path");
});

const week = 7 * 24 * 3600_000;
const aged = async (path: string, ms: number) => { const at = new Date(Date.now() - ms); await utimes(path, at, at); };

test("a temporary file lies in the test's own temporary folder, has no key, and a test without its own home gets none", async () => {
    const ctx: any = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "mock:test", title: "shots" });
    const a = await ctx.fns.blobs.put({ bytes, name: "shot.png", agentId: agent.id, temp: true, now });
    expect(a.key).toBe("");
    expect(a.path).toBe(join(ctx.env.HYPER_HOME, "tmp", "blobs", `${agent.id}-shots`, `2026-12-23-1435-shot-${a.hash.slice(0, 8)}.png`));
    expect(await readdir(join(ctx.env.HYPER_HOME, "blobs")).catch(() => [])).toEqual([]);
    // The instance root of a test is the checkout the live server runs from: its .hyper/tmp/blobs must stay out of reach.
    delete ctx.env.HYPER_HOME;
    await expect(ctx.fns.blobs.tempRoot({})).rejects.toThrow("needs its own HYPER_HOME");
    await expect(ctx.fns.blobs.sweepTemp({})).rejects.toThrow("needs its own HYPER_HOME");
    await expect(ctx.fns.blobs.put({ bytes, name: "shot.png", temp: true })).rejects.toThrow("needs its own HYPER_HOME");
});

test("the cleanup deletes temporary files older than a week and nothing else", async () => {
    const ctx: any = await mkTestCtx();
    const home = ctx.env.HYPER_HOME, root = join(home, "tmp", "blobs");
    expect(await ctx.fns.blobs.sweepTemp({})).toEqual({ root, removed: 0, bytes: 0, kept: 0 });
    const put = (name: string, temp = true, text = name) => ctx.fns.blobs.put({ bytes: new TextEncoder().encode(text), name, agentId: "ab", temp });
    const old = await put("old.png"), young = await put("young.png"), almost = await put("almost.png"), kept = await put("kept.png", false);
    const dir = join(root, "ab");
    // What must survive although it is old: a kept blob, a file with a name blobs.put does not give, a file one
    // folder deeper, a file in another .hyper/tmp-like folder, and whatever a link points at.
    const foreign = join(dir, "notes.txt"), deep = join(dir, "sub", old.path.split("/").pop()!), scratch = join(home, "tmp", "cbuy", "work.txt");
    const outside = join(home, "outside"), target = join(outside, "2026-12-01-1200-target-01234567.png");
    for (const path of [foreign, deep, scratch, target]) await Bun.write(path, "keep me");
    await symlink(target, join(dir, "2026-12-01-1200-link-01234567.png"));
    await symlink(outside, join(root, "linked"));
    await mkdir(join(root, "empty"));
    for (const path of [old.path, kept.path, foreign, deep, scratch, target, join(root, "empty")]) await aged(path, week + 60_000);
    await aged(almost.path, week - 60_000);

    expect(await ctx.fns.blobs.sweepTemp({})).toEqual({ root, removed: 1, bytes: 7, kept: 5 });
    expect(await Bun.file(old.path).exists()).toBe(false);
    for (const path of [young.path, almost.path, kept.path, foreign, deep, scratch, target]) expect(await Bun.file(path).exists()).toBe(true);
    expect((await lstat(join(dir, "2026-12-01-1200-link-01234567.png"))).isSymbolicLink()).toBe(true);
    expect((await readdir(root)).sort()).toEqual(["ab", "linked"]);
});

test("the cleanup refuses a temporary folder that is a link to somewhere else", async () => {
    const ctx: any = await mkTestCtx();
    const home = ctx.env.HYPER_HOME, elsewhere = join(home, "elsewhere", "ab"), victim = join(elsewhere, "2026-12-01-1200-victim-01234567.png");
    await Bun.write(victim, "keep me");
    await aged(victim, week + 60_000);
    await mkdir(join(home, "tmp"), { recursive: true });
    await symlink(join(home, "elsewhere"), join(home, "tmp", "blobs"));
    await expect(ctx.fns.blobs.sweepTemp({})).rejects.toThrow("not a plain folder");
    expect(await Bun.file(victim).exists()).toBe(true);
});

test("storing a temporary file starts the cleanup, at most once in six hours", async () => {
    const ctx: any = await mkTestCtx();
    const put = (name: string) => ctx.fns.blobs.put({ bytes, name, agentId: "ab", temp: true });
    const first = await put("first.png");
    await aged(first.path, week + 60_000);
    const second = await put("second.png");
    expect(await Bun.file(first.path).exists()).toBe(true);
    ctx.state.blobs.sweptAt -= 6 * 3600_000 + 1;
    await put("third.png");
    expect(await Bun.file(first.path).exists()).toBe(false);
    expect(await Bun.file(second.path).exists()).toBe(true);
});
