import { beforeEach, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { mkTestCtx } from "../_testCtx.entry";

const Image = (Bun as any).Image;
let c: any, dir: string;
beforeEach(async () => { c = await mkTestCtx(); dir = await mkdtemp(join(tmpdir(), "hyper-images-")); });

// Every pixel is different from its neighbours: red is x, green is y, blue mixes both.
const colour = (x: number, y: number) => [x % 256, y % 256, (x * 7 + y * 13) % 256];
async function picture(width: number, height: number): Promise<Uint8Array> {
    const raw = Buffer.alloc((width * 3 + 1) * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(colour(x, y), y * (width * 3 + 1) + 1 + x * 3);
    const chunk = (type: string, body: Buffer) => { const b = Buffer.alloc(12 + body.length); b.writeUInt32BE(body.length, 0); b.write(type, 4, "latin1"); body.copy(b, 8); b.writeUInt32BE(Bun.hash.crc32(b.subarray(4, 8 + body.length)), 8 + body.length); return b; };
    const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
    return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}
// images.crop writes unfiltered rows, so its pixels can be read back directly.
function pixels(png: Uint8Array) {
    const b = Buffer.from(png), data: Buffer[] = [];
    for (let at = 8; at < b.length;) { const n = b.readUInt32BE(at); if (b.toString("latin1", at + 4, at + 8) === "IDAT") data.push(b.subarray(at + 8, at + 8 + n)); at += 12 + n; }
    const width = b.readUInt32BE(16), step = ({ 2: 3, 6: 4 } as any)[b[25]!], raw = inflateSync(Buffer.concat(data));
    return { width, height: b.readUInt32BE(20), at: (x: number, y: number) => [...raw.subarray(y * (width * step + 1) + 1 + x * step, y * (width * step + 1) + 4 + x * step)] };
}

test("a crop holds exactly the asked pixels of the original, corners included", async () => {
    const png = new Uint8Array(await new Image(await picture(300, 200)).png().bytes());
    for (const crop of [{ x: 0, y: 0, width: 50, height: 40 }, { x: 113, y: 57, width: 31, height: 64 }, { x: 250, y: 160, width: 50, height: 40 }]) {
        const cut = pixels(await c.fns.images.crop({ png, crop }));
        expect([cut.width, cut.height]).toEqual([crop.width, crop.height]);
        for (const [x, y] of [[0, 0], [crop.width - 1, 0], [0, crop.height - 1], [crop.width - 1, crop.height - 1], [17, 23]] as const)
            expect(cut.at(x, y)).toEqual(colour(crop.x + x, crop.y + y));
    }
    await expect(c.fns.images.crop({ png, crop: { x: 280, y: 0, width: 50, height: 10 } })).rejects.toThrow("inside 300×200");
});

test("read shows an image whole, smaller or in part, and says the scale", async () => {
    const path = join(dir, "schema.png");
    await Bun.write(path, await picture(1500, 1000));
    const size = async (r: any) => { const m = await new Image(Buffer.from(r.content[0].data, "base64")).metadata(); return [m.width, m.height]; };
    const whole = await c.fns.tools.read({ path });
    expect(whole.output).toBe(`[image: ${path}] · original 1500×1000`);
    expect(await size(whole)).toEqual([1500, 1000]);
    const small = await c.fns.tools.read({ path, size: 600 });
    expect(small.output).toContain("shown 600×400, 1 px here = 2.5 px of the original");
    expect(await size(small)).toEqual([600, 400]);
    // Trimmed to the border, never enlarged.
    const part = await c.fns.tools.read({ path, size: 1200, crop: { x: 1400, y: 900, width: 400, height: 400 } });
    expect(part.output).toEndWith("part x 1400, y 900, 100×100");
    expect(await size(part)).toEqual([100, 100]);
    await expect(c.fns.tools.read({ path, crop: { x: 2000, y: 0, width: 10, height: 10 } })).rejects.toThrow("outside the image");
});

test("a crop can be given in pixels of the thumbnail or of any smaller copy", async () => {
    const path = join(dir, "schema.png");
    await Bun.write(path, await picture(1500, 1000));
    const part = async (crop: any) => (await c.fns.images.view({ path, crop })).caption.split(" · ").slice(2).join(" · ");
    // 1500 / 400 = 3.75: the cut covers every asked pixel of the copy.
    expect(await part({ x: 100, y: 40, width: 20, height: 10, of: 400 })).toBe("part x 375, y 150, 75×38");
    expect(await part({ x: 100, y: 40, width: 20, height: 10, of: 750 })).toBe("part x 200, y 80, 40×20");
    // The whole thumbnail is the whole image, and a copy is never larger than the original.
    expect(await part({ x: 0, y: 0, width: 400, height: 267, of: 400 })).toBe("part x 0, y 0, 1500×1000");
    expect(await part({ x: 100, y: 40, width: 20, height: 10, of: 4000 })).toBe("part x 100, y 40, 20×10");
    await expect(c.fns.images.view({ path, crop: { x: 0, y: 0, width: 5, height: 5, of: 0 } })).rejects.toThrow("crop.of");
});

test("only the ways that work for the model are offered", async () => {
    const agent = await c.fns.agent.start({ model: "mock:test" });
    const [up] = await c.fns.attachments.saveUploads({ agentId: agent.id, files: [new File([await picture(900, 600)], "a.png", { type: "image/png" })] });
    await c.fns.attachments.commitUploads({ agentId: agent.id, messageIdx: 0, uploads: [up] });
    const offered = async (ways?: string[]) => {
        const [sent] = await c.fns.attachments.resolveContent({ messages: [{ role: "user", content: [up.ref] }], ways });
        const text = sent.content.slice(2).map((p: any) => p.text).join("");
        return [text.includes("read({"), text.includes("images.ask({ images: [{ path"), text.includes("withChat: true")];
    };
    expect(await offered()).toEqual([true, true, true]);
    expect(await offered(["read", "ask"])).toEqual([true, true, false]);
    expect(await offered([])).toEqual([false, false, false]);
    // A Cursor chat gets the short list through the real request builder.
    await c.fns.session.appendMessage({ id: agent.id, message: { role: "user", content: [{ type: "text", text: "look" }, up.ref] } });
    await c.fns.session.syncAgentState({ agent });
    const listed = async () => JSON.stringify((await c.fns.agent.buildLlmRequest({ agent })).messages).includes("withChat: true");
    expect(await listed()).toBe(true);
    const real = c.state.registry.llm.resolveEndpoint;
    c.state.registry.llm.resolveEndpoint = async (...a: any[]) => ({ ...await real(...a), api: "cursor" });
    expect(await listed()).toBe(false);
});

test("images.ask without a model leaves a chat model that cannot take images for one that can", async () => {
    const path = join(dir, "a.png");
    await Bun.write(path, await picture(900, 600));
    const agent = await c.fns.agent.start({ model: "mock:test" });
    const asked: string[] = [];
    c.state.registry.llm.call = async (_c: any, _s: any, o: any) => { asked.push(o.model); return { text: "ok", model: o.model, usage: null }; };
    for (const api of ["cursor", "harness", "interactions", "mock"]) {
        c.state.registry.llm.resolveEndpoint = async () => ({ url: "", apiKey: null, modelId: "m", provider: "p", account: "default", kind: "subscription", api });
        await c.fns.images.ask({ agent, images: [{ path }], question: "?" });
    }
    await c.fns.images.ask({ agent, images: [{ path }], question: "?", model: "cursor:composer-2.5" });
    const eyes = "claude-code:claude-sonnet-5-6";
    expect(asked).toEqual([eyes, eyes, eyes, "mock:test", "cursor:composer-2.5"]);
});

test("an attached image reaches the model as a description and a thumbnail, the same bytes every time", async () => {
    const agent = await c.fns.agent.start({ model: "mock:test", title: "pics" });
    const file = new File([await picture(1500, 1000)], "schema.png", { type: "image/png" });
    const [up] = await c.fns.attachments.saveUploads({ agentId: agent.id, files: [file] });
    expect(up.ref).toMatchObject({ type: "image_ref", width: 1500, height: 1000, view: "described" });
    await c.fns.attachments.commitUploads({ agentId: agent.id, messageIdx: 0, uploads: [up] });
    const messages = [{ role: "user", content: [{ type: "text", text: "what is wrong here?" }, up.ref] }];
    const [sent] = await c.fns.attachments.resolveContent({ messages });
    expect(sent.content.map((p: any) => p.type)).toEqual(["text", "text", "image", "text"]);
    expect(sent.content[1].text).toContain("[Image 1] schema.png · 1500×1000");
    expect(sent.content[1].text).toContain(`Path: ${up.pending.storagePath}`);
    expect(sent.content[1].text).toContain("size 1200 ≈ 1247 tokens");
    expect(sent.content[3].text).toContain("read({ host: \"local\", path, crop: { x, y, width, height, of: 400 }");
    const thumb = await new Image(Buffer.from(sent.content[2].data, "base64")).metadata();
    expect([thumb.width, thumb.height]).toEqual([400, 267]);
    expect(await c.fns.attachments.resolveContent({ messages })).toEqual([sent]);
    // A ref from before this change keeps going whole.
    const { view: _v, width: _w, height: _h, ...old } = up.ref;
    const [before] = await c.fns.attachments.resolveContent({ messages: [{ role: "user", content: [old] }] });
    expect(before.content).toEqual([{ type: "image", data: Buffer.from(await file.arrayBuffer()).toString("base64"), mimeType: "image/png" }]);
});

test("a small image is shown in full, without the list of ways to open it", async () => {
    const agent = await c.fns.agent.start({ model: "mock:test" });
    const [up] = await c.fns.attachments.saveUploads({ agentId: agent.id, files: [new File([await picture(120, 80)], "icon.png", { type: "image/png" })] });
    await c.fns.attachments.commitUploads({ agentId: agent.id, messageIdx: 0, uploads: [up] });
    const [sent] = await c.fns.attachments.resolveContent({ messages: [{ role: "user", content: [up.ref] }] });
    expect(sent.content.map((p: any) => p.type)).toEqual(["text", "image"]);
    expect(sent.content[0].text).toContain("Shown below in full.");
});

test("images.ask sends the images to one request on the chosen model, with no fallback", async () => {
    const path = join(dir, "a.png");
    await Bun.write(path, await picture(1500, 1000));
    let asked: any;
    c.state.registry.llm.call = async (_c: any, _s: any, o: any) => { asked = o; return { text: " two boxes ", model: o.model, usage: null }; };
    const agent = await c.fns.agent.start({ model: "mock:test" });
    expect(await c.fns.images.ask({ agent, images: [{ path }], question: "What is there?", model: "mock:eyes" })).toMatchObject({ answer: "two boxes", model: "mock:eyes" });
    expect(asked).toMatchObject({ model: "mock:eyes", noFallback: true });
    expect(asked.user).toBe("Image 1: a.png · original 1500×1000 · shown 1200×800, 1 px here = 1.25 px of the original\n\nWhat is there?");
    expect(asked.images).toHaveLength(1);
    await expect(c.fns.images.ask({ agent, images: [{ path }], question: "?", model: "mock:eyes", withChat: true })).rejects.toThrow("chat's model");
});

test("images.ask withChat is one request with the chat in front: same prefix, nothing stored, no tool run", async () => {
    const path = join(dir, "a.png");
    await Bun.write(path, await picture(900, 600));
    const agent = await c.fns.agent.start({ model: "mock:test" });
    await c.fns.session.appendMessage({ id: agent.id, message: { role: "user", content: "we discuss maps" } });
    await c.fns.session.syncAgentState({ agent });
    const plain = await c.fns.agent.buildLlmRequest({ agent });
    let seen: any, ran = 0;
    c.state.registry.tools.call = async () => { ran++; return { output: "" }; };
    c.state.registry.llm.stream = async (_c: any, _s: any, o: any) => { seen = await c.fns.agent.buildLlmRequest({ agent: o.agent }); return { text: "a map", usage: {}, finishReason: "stop", toolCalls: [{ id: "x", name: "bash", args: { command: "true" } }] }; };
    expect(await c.fns.images.ask({ agent, images: [{ path }], question: "Which one?", withChat: true })).toMatchObject({ answer: "a map", model: "mock:test" });
    expect(seen.system).toBe(plain.system);
    expect(seen.messages.slice(0, seen.cacheableMessageCount)).toEqual(plain.messages.slice(0, plain.cacheableMessageCount));
    expect(seen.messages).toHaveLength(seen.cacheableMessageCount + 1);
    expect(seen.messages.at(-1).content.map((p: any) => p.type)).toEqual(["image", "text"]);
    expect(ran).toBe(0);
    expect(await c.fns.session.getMessages({ id: agent.id })).toHaveLength(1);
    expect((agent as any).requestTail).toBeUndefined();
    expect(await c.fns.procs.db.select({ sql: "SELECT id FROM agents WHERE parent_id = ?", params: [agent.id] })).toEqual([]);
});

test("Stop on the calling tool stops both kinds of images.ask", async () => {
    const path = join(dir, "a.png");
    await Bun.write(path, await picture(900, 600));
    const agent = await c.fns.agent.start({ model: "mock:test" });
    for (const withChat of [false, true]) {
        const stop = new AbortController();
        const child = Object.create(c);
        child.signal = stop.signal;
        let got: AbortSignal | undefined;
        const wait = async (_c: any, _s: any, o: any) => { got = o.signal; return await new Promise((_, reject) => o.signal.addEventListener("abort", () => reject(new Error("stopped")), { once: true })); };
        c.state.registry.llm.call = wait;
        c.state.registry.llm.stream = wait;
        const asked = child.fns.images.ask({ agent, images: [{ path }], question: "?", withChat });
        asked.catch(() => {});
        while (!got) await Bun.sleep(2);
        stop.abort("aborted_by_user");
        await expect(asked).rejects.toThrow("stopped");
    }
});

test("llm.call refuses images on a protocol it cannot send them with, before any request", async () => {
    c.state.registry.llm.resolveEndpoint = async () => ({ url: "http://127.0.0.1:1", apiKey: null, modelId: "m", provider: "google-ultra", account: "default", kind: "subscription", api: "interactions" });
    await expect(c.fns.llm.call({ model: "google-ultra:m", user: "?", images: [{ data: "AAAA", mimeType: "image/png" }], noFallback: true })).rejects.toThrow("images are not supported");
});

test("an image whose thumbnail cannot be made is still named with its path", async () => {
    const agent = await c.fns.agent.start({ model: "mock:test" });
    const [up] = await c.fns.attachments.saveUploads({ agentId: agent.id, files: [new File([await picture(900, 600)], "a.png", { type: "image/png" })] });
    await c.fns.attachments.commitUploads({ agentId: agent.id, messageIdx: 0, uploads: [up] });
    c.state.registry.images.thumb = async () => { throw new Error("disk full"); };
    const [sent] = await c.fns.attachments.resolveContent({ messages: [{ role: "user", content: [up.ref] }] });
    expect(sent.content).toHaveLength(1);
    expect(sent.content[0].text).toContain(String(up.pending.storagePath));
});

test("old images leave an Anthropic request ten at a time, so the ones before a new image stay as they were", () => {
    const shown = (n: number) => JSON.stringify(c.fns.llm.toAnthropicMessages({ messages: Array.from({ length: n }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: [{ type: "image", data: `img${i}`, mimeType: "image/png" }] })) })).match(/"data":"img\d+"/g)!.length;
    expect([20, 21, 25, 30, 31].map(shown)).toEqual([20, 11, 15, 20, 11]);
});

test("old images never push out the ones being asked about", () => {
    const image = (n: string) => ({ type: "image", data: n, mimeType: "image/png" });
    const messages = [...Array.from({ length: 11 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: [image(`old${i}`)] })), { role: "user", content: Array.from({ length: 20 }, (_, i) => image(`new${i}`)) }];
    const sent = JSON.stringify(c.fns.llm.toAnthropicMessages({ messages }));
    expect(sent.match(/"data":"new\d+"/g)).toHaveLength(20);
    expect(sent.match(/"data":"old\d+"/g)).toBeNull();
});

test("an undecodable image is named by its path in every request, and token estimates follow what is shown", async () => {
    const agent = await c.fns.agent.start({ model: "mock:test" });
    const broken = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1, 2, 3]);
    const [up] = await c.fns.attachments.saveUploads({ agentId: agent.id, files: [new File([broken], "b.png", { type: "image/png" })] });
    expect(up.ref.view).toBe("file");
    await c.fns.attachments.commitUploads({ agentId: agent.id, messageIdx: 0, uploads: [up] });
    const [sent] = await c.fns.attachments.resolveContent({ messages: [{ role: "user", content: [up.ref] }] });
    expect(sent.content.map((p: any) => p.type)).toEqual(["text"]);
    const path = join(dir, "a.png");
    await Bun.write(path, await picture(1500, 1000));
    const { image } = await c.fns.images.view({ path, size: 280 });
    expect(c.fns.compaction.estimateTokens({ messages: [{ role: "tool", content: [image] }] })).toBe(70);
});
