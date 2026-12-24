import { beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { mkTestCtx } from "../_testCtx.entry";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let c: any, agent: any, asAgent: any;
beforeEach(async () => {
    c = await mkTestCtx();
    agent = await c.fns.agent.start({ model: "mock:test", title: "made files" });
    asAgent = Object.create(c);
    asAgent.session = { agent };
});
const rows = () => c.fns.procs.db.select({ sql: "SELECT * FROM attachments WHERE agent_id = ?", params: [agent.id] });
const keptDir = () => join(c.env.HYPER_HOME, "blobs", `${agent.id}-made-files/`);
const tempDir = () => join(c.env.HYPER_HOME, "tmp", "blobs", `${agent.id}-made-files/`);
// Plugins are optional and not mounted in a fast test: the real function is put into the registry by hand.
const plugin = async (path: string) => (await import(`../../plugins/${path}`)).default;

test("a file given by the agent stays in the chat's folder, is served and is shown by its markdown", async () => {
    const source = join(c.env.HYPER_HOME, "report.csv");
    await Bun.write(source, "a,b\n1,2\n");
    const kept = await asAgent.fns.attachments.add({ path: source });
    expect(kept.path).toStartWith(keptDir());
    expect(kept.markdown).toBe(`[report.csv](/attachments/${agent.id}/${kept.id})`);
    await Bun.file(source).delete();
    const served = await c.fns.attachments.response({ id: kept.id, agentId: agent.id });
    expect(served.status).toBe(200);
    expect(await served.text()).toBe("a,b\n1,2\n");
    const picture = await asAgent.fns.attachments.add({ bytes: png, name: "shot.png" });
    expect(picture.markdown).toBe(`![shot.png](${picture.url})`);
    expect(c.fns.agent.sanitizeHtmlBody({ html: `<img src="${picture.url}">` })).toContain(picture.url);
    expect((await c.fns.attachments.response({ id: picture.id, agentId: agent.id })).headers.get("content-disposition")).toStartWith("inline");
});

test("the same file twice is one record; another chat cannot open it", async () => {
    const a = await asAgent.fns.attachments.add({ bytes: png, name: "shot.png" });
    const b = await asAgent.fns.attachments.add({ bytes: png, name: "shot.png" });
    expect(b).toEqual(a);
    const source = join(c.env.HYPER_HOME, "shot.png");
    await Bun.write(source, png);
    expect(await asAgent.fns.attachments.add({ path: source })).toEqual(a);
    expect(await rows()).toHaveLength(1);
    const other = await c.fns.agent.start({ model: "mock:test", title: "other" });
    expect((await c.fns.attachments.response({ id: a.id, agentId: other.id })).status).toBe(404);
});

test("a page or an SVG made by an agent is downloaded, not opened as a page of Hyper", async () => {
    for (const [name, text] of [["x.html", "<script>1</script>"], ["x.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>"]] as const) {
        const kept = await asAgent.fns.attachments.add({ bytes: new TextEncoder().encode(text), name });
        expect((await c.fns.attachments.response({ id: kept.id, agentId: agent.id })).headers.get("content-disposition")).toStartWith("attachment");
    }
});

test("wrong calls say what is missing and store nothing", async () => {
    await expect(asAgent.fns.attachments.add({})).rejects.toThrow("either path or bytes");
    await expect(asAgent.fns.attachments.add({ bytes: png })).rejects.toThrow("need a name");
    await expect(asAgent.fns.attachments.add({ path: "/no/such/file.png" })).rejects.toThrow("no such file");
    await expect(c.fns.attachments.add({ bytes: png, name: "a.png" })).rejects.toThrow("agentId is required");
    // Bytes that went through JSON (a background eval) are a plain object, not the file.
    await expect(asAgent.fns.attachments.add({ bytes: JSON.parse(JSON.stringify(new Uint8Array(png))), name: "a.png" })).rejects.toThrow("pass path");
    expect(await rows()).toHaveLength(0);
});

test("a folder is not a file to keep", async () => {
    await expect(asAgent.fns.attachments.add({ path: c.env.HYPER_HOME })).rejects.toThrow("not a file");
    await expect(asAgent.fns.attachments.add({ path: c.env.HYPER_HOME, temp: true })).rejects.toThrow("not a file");
    expect(await rows()).toHaveLength(0);
});

test("a file cannot be kept for a chat that does not exist", async () => {
    await expect(c.fns.attachments.add({ bytes: png, name: "a.png", agentId: "nosuch" })).rejects.toThrow("no such chat: nosuch");
    expect((await c.fns.procs.db.select({ sql: "SELECT id FROM attachments", params: [] })).length).toBe(0);
    expect(await Bun.file(join(c.env.HYPER_HOME, "blobs", "nosuch")).exists()).toBe(false);
});

test("a call that knows only the agent's id (a background eval) keeps the file in that chat", async () => {
    const byId = Object.create(c);
    byId.session = { kind: "agent", agentId: agent.id };
    expect((await byId.fns.attachments.add({ bytes: png, name: "shot.png" })).path).toStartWith(keptDir());
});

test("a temporary file has a path but no record and no link; given again without temp it is kept", async () => {
    const shot = await asAgent.fns.attachments.add({ bytes: png, name: "shot.png", temp: true });
    expect(shot).toEqual({ path: shot.path, name: "shot.png", mimeType: "image/png", size: png.length, temp: true });
    expect(shot.path).toStartWith(tempDir());
    expect(new Uint8Array(await Bun.file(shot.path).arrayBuffer())).toEqual(new Uint8Array(png));
    expect(await rows()).toHaveLength(0);
    const kept = await asAgent.fns.attachments.add({ path: shot.path, name: "shot.png" });
    expect(kept.path).toStartWith(keptDir());
    expect(kept.markdown).toBe(`![shot.png](${kept.url})`);
    expect(await rows()).toHaveLength(1);
    // Outside a chat a temporary file still has a place; a kept one does not.
    expect((await c.fns.attachments.add({ bytes: png, name: "shot.png", temp: true })).path).toStartWith(join(c.env.HYPER_HOME, "tmp", "blobs", "shared/"));
});

test("a browser screenshot without a destination is temporary; with one it goes there", async () => {
    c.state.registry.cdp = { send: async () => ({ data: png.toString("base64") }) };
    c.state.registry.browser = { screenshot: await plugin("browser/src/browser/screenshot.ts") };
    expect(await asAgent.fns.browser.screenshot({})).toStartWith(tempDir());
    expect(await c.fns.browser.screenshot({})).toStartWith(join(c.env.HYPER_HOME, "tmp", "blobs", "shared/"));
    const wanted = join(c.env.HYPER_HOME, "mine.png");
    expect(await asAgent.fns.browser.screenshot({ path: wanted })).toBe(wanted);
    expect(await rows()).toHaveLength(0);
});

test("a picture of the desktop is temporary", async () => {
    c.state.registry.desktop = { call: await plugin("desktop/src/desktop/call.ts") };
    const pool: Map<string, any> = ((globalThis as any).__desktopCuaPool ??= new Map());
    const host = `test-${crypto.randomUUID()}`;
    // A connection that is already open: no cua-driver is started.
    pool.set(host, { dead: false, ready: Promise.resolve(), pending: new Map(), idleMs: 0, send: async () => ({ content: [{ type: "image", data: png.toString("base64"), mimeType: "image/png" }] }) });
    try {
        const seen = await asAgent.fns.desktop.call({ host, tool: "screenshot" });
        expect(seen.images).toHaveLength(1);
        expect(seen.images[0]).toStartWith(tempDir());
        expect(await rows()).toHaveLength(0);
    } finally { pool.delete(host); }
});

test("generated images without a destination are kept with the chat", async () => {
    c.state.registry.nanobanana = { generate: await plugin("nanobanana/src/nanobanana/generate.ts"), project: async () => "p", accessToken: async () => "t" };
    const real = globalThis.fetch;
    globalThis.fetch = (async () => Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: png.toString("base64") } }] } }] })) as any;
    try {
        const made = await asAgent.fns.nanobanana.generate({ prompt: "a dot" });
        expect(made.files).toHaveLength(1);
        expect(made.files[0]).toStartWith(keptDir());
    } finally { globalThis.fetch = real; }
});
