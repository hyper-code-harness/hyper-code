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

test("a chat on another machine is told that the image is local", async () => {
    const agent = await c.fns.agent.start({ model: "mock:test" });
    const [up] = await c.fns.attachments.saveUploads({ agentId: agent.id, files: [new File([await picture(900, 600)], "a.png", { type: "image/png" })] });
    await c.fns.attachments.commitUploads({ agentId: agent.id, messageIdx: 0, uploads: [up] });
    const told = async (workspaceHost: string | null) => {
        const chat = Object.create(c);
        chat.session = { agent: { ...agent, workspaceHost } };
        const [sent] = await chat.fns.attachments.resolveContent({ messages: [{ role: "user", content: [up.ref] }] });
        return sent.content[0].text.split("\n")[1];
    };
    expect(await told(null)).toBe(`Path: ${up.pending.storagePath}`);
    expect(await told("dojo")).toBe(`Path: ${up.pending.storagePath} (host: local)`);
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
    expect(sent.content.map((p: any) => p.type)).toEqual(["text", "text", "image"]);
    expect(sent.content[1].text).toContain("[Image 1] schema.png · 1500×1000");
    expect(sent.content[1].text).toContain(`Path: ${up.pending.storagePath}`);
    const thumb = await new Image(Buffer.from(sent.content[2].data, "base64")).metadata();
    expect([thumb.width, thumb.height]).toEqual([400, 267]);
    expect(await c.fns.attachments.resolveContent({ messages })).toEqual([sent]);
    // A ref from before this change keeps going whole.
    const { view: _v, width: _w, height: _h, ...old } = up.ref;
    const [before] = await c.fns.attachments.resolveContent({ messages: [{ role: "user", content: [old] }] });
    expect(before.content).toEqual([{ type: "image", data: Buffer.from(await file.arrayBuffer()).toString("base64"), mimeType: "image/png" }]);
});

test("a small image is sent as it is, not as a thumbnail", async () => {
    const agent = await c.fns.agent.start({ model: "mock:test" });
    const [up] = await c.fns.attachments.saveUploads({ agentId: agent.id, files: [new File([await picture(120, 80)], "icon.png", { type: "image/png" })] });
    await c.fns.attachments.commitUploads({ agentId: agent.id, messageIdx: 0, uploads: [up] });
    const [sent] = await c.fns.attachments.resolveContent({ messages: [{ role: "user", content: [up.ref] }] });
    expect(sent.content.map((p: any) => p.type)).toEqual(["text", "image"]);
});

// A JPEG with the note phones write: "turn me n" (EXIF orientation), in an APP1 segment right after the start marker.
function turned(jpeg: Uint8Array, n: number): Uint8Array {
    const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, n, 0, 0, 0, 0, 0, 0])]);
    const head = Buffer.alloc(4); head.writeUInt16BE(0xffe1, 0); head.writeUInt16BE(body.length + 2, 2);
    return new Uint8Array(Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)]));
}

test("a phone photo stored sideways is handed over upright, whole and as a small thumbnail", async () => {
    // Stored 60 wide: the left half red, the right half blue.
    const flat = async (width: number, height: number) => {
        const raw = Buffer.alloc((width * 3 + 1) * height);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(x < width / 2 ? [255, 0, 0] : [0, 0, 255], y * (width * 3 + 1) + 1 + x * 3);
        const chunk = (type: string, body: Buffer) => { const b = Buffer.alloc(12 + body.length); b.writeUInt32BE(body.length, 0); b.write(type, 4, "latin1"); body.copy(b, 8); b.writeUInt32BE(Bun.hash.crc32(b.subarray(4, 8 + body.length)), 8 + body.length); return b; };
        const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
        return new Uint8Array(await new Image(new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]))).jpeg({ quality: 95 }).bytes());
    };
    const jpeg = await flat(60, 40);
    expect(c.fns.images.orientation({ bytes: jpeg })).toBe(1);
    expect(c.fns.images.orientation({ bytes: await picture(10, 10) })).toBe(1);
    // The stored pixels of what was handed over, read without the note: a reader that ignores it sees exactly these.
    const stored = async (data: string) => {
        const bytes = new Uint8Array(Buffer.from(data, "base64"));
        expect(c.fns.images.orientation({ bytes })).toBe(1);
        const png = new Uint8Array(await new Image(bytes).png().bytes()), meta = await new Image(png).metadata();
        const one = async (x: number, y: number) => pixels(await c.fns.images.crop({ png, crop: { x, y, width: 1, height: 1 } })).at(0, 0);
        return { width: meta.width, height: meta.height, topLeft: await one(2, 2), bottomRight: await one(meta.width - 3, meta.height - 3) };
    };
    const red = (p: number[]) => p[0]! > 200 && p[2]! < 60, blue = (p: number[]) => p[2]! > 200 && p[0]! < 60;

    // 6 = turn a quarter clockwise: red goes to the top, blue to the bottom, and the picture becomes 40×60.
    const quarter = join(dir, "quarter.jpg");
    await Bun.write(quarter, turned(jpeg, 6));
    const whole = await c.fns.images.view({ path: quarter });
    expect(whole).toMatchObject({ width: 40, height: 60, original: { width: 40, height: 60 } });
    const seen = await stored(whole.image.data);
    expect(seen).toMatchObject({ width: 40, height: 60 });
    expect(red(seen.topLeft) && blue(seen.bottomRight)).toBe(true);

    // 3 = upside down: the size stays, red goes to the right.
    const half = join(dir, "half.jpg");
    await Bun.write(half, turned(jpeg, 3));
    const flipped = await stored((await c.fns.images.view({ path: half })).image.data);
    expect(flipped).toMatchObject({ width: 60, height: 40 });
    expect(blue(flipped.topLeft) && red(flipped.bottomRight)).toBe(true);

    // A photo that already fits the thumbnail is not sent as it is either.
    const small = await stored((await c.fns.images.thumb({ path: quarter })).image.data);
    expect(small).toMatchObject({ width: 40, height: 60 });
    expect(red(small.topLeft) && blue(small.bottomRight)).toBe(true);

    // An upright JPEG still goes out byte for byte.
    const plain = join(dir, "plain.jpg");
    await Bun.write(plain, jpeg);
    expect((await c.fns.images.view({ path: plain })).image.data).toBe(Buffer.from(jpeg).toString("base64"));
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
});

test("images.ask has no request with the chat in front: withChat is refused and a chat request takes no extra rows", async () => {
    const path = join(dir, "a.png");
    await Bun.write(path, await picture(900, 600));
    const agent = await c.fns.agent.start({ model: "mock:test" });
    await c.fns.session.appendMessage({ id: agent.id, message: { role: "user", content: "we discuss maps" } });
    await c.fns.session.syncAgentState({ agent });
    let asked = 0;
    c.state.registry.llm.call = async () => { asked++; return { text: "x", model: "mock:test", usage: null }; };
    c.state.registry.llm.stream = async () => { asked++; return { text: "x", usage: {}, finishReason: "stop", toolCalls: [] }; };
    await expect(c.fns.images.ask({ agent, images: [{ path }], question: "Which one?", withChat: true } as any)).rejects.toThrow("withChat was removed");
    expect(asked).toBe(0);
    // The hook the removed mode used: rows on the agent object must not reach a request.
    const plain = await c.fns.agent.buildLlmRequest({ agent });
    const tailed = await c.fns.agent.buildLlmRequest({ agent: { ...agent, requestTail: [{ role: "user", content: "zzTAILzz" }] } });
    expect(JSON.stringify(tailed.messages)).not.toContain("zzTAILzz");
    expect(tailed.messages).toHaveLength(plain.messages.length);
});

test("Stop on the calling tool stops images.ask", async () => {
    const path = join(dir, "a.png");
    await Bun.write(path, await picture(900, 600));
    const agent = await c.fns.agent.start({ model: "mock:test" });
    const stop = new AbortController();
    const child = Object.create(c);
    child.signal = stop.signal;
    let got: AbortSignal | undefined;
    c.state.registry.llm.call = async (_c: any, _s: any, o: any) => { got = o.signal; return await new Promise((_, reject) => o.signal.addEventListener("abort", () => reject(new Error("stopped")), { once: true })); };
    const asked = child.fns.images.ask({ agent, images: [{ path }], question: "?" });
    asked.catch(() => {});
    while (!got) await Bun.sleep(2);
    stop.abort("aborted_by_user");
    await expect(asked).rejects.toThrow("stopped");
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

test("old images leave a Claude request ten at a time, so the ones before a new image stay as they were", () => {
    const history = (n: number) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: [{ type: "image", data: `img${i}`, mimeType: "image/png" }] }));
    const shown = (n: number) => JSON.stringify(c.fns.llm.toAnthropicMessages({ messages: c.fns.llm.limitImages({ messages: history(n), api: "anthropic" }).messages })).match(/"data":"img\d+"/g)!.length;
    expect([20, 21, 25, 30, 31].map(shown)).toEqual([20, 11, 15, 20, 11]);
});

test("old images never push out the ones being asked about", () => {
    const image = (n: string) => ({ type: "image", data: n, mimeType: "image/png" });
    const messages = [...Array.from({ length: 11 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: [image(`old${i}`)] })), { role: "user", content: Array.from({ length: 20 }, (_, i) => image(`new${i}`)) }];
    const sent = JSON.stringify(c.fns.llm.toAnthropicMessages({ messages: c.fns.llm.limitImages({ messages, api: "anthropic" }).messages }));
    expect(sent.match(/"data":"new\d+"/g)).toHaveLength(20);
    expect(sent.match(/"data":"old\d+"/g)).toBeNull();
});

test("the number of images in a request is decided in one place, by the protocol it is sent with", () => {
    const history = Array.from({ length: 25 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: [{ type: "text", text: `t${i}` }, { type: "image", data: `img${i}`, mimeType: "image/png" }] }));
    const images = (messages: any[]) => messages.flatMap(m => m.content).filter((p: any) => p.type === "image").map((p: any) => p.data);
    // A protocol without a limit of its own gets the history as it is, the very same array.
    for (const api of ["responses", "openai", "interactions", undefined]) expect(c.fns.llm.limitImages({ messages: history, api }).messages).toBe(history);
    const claude = c.fns.llm.limitImages({ messages: history, api: "anthropic" });
    expect(claude.omitted).toBe(10);
    expect(images(claude.messages)).toEqual(Array.from({ length: 15 }, (_, i) => `img${i + 10}`));
    // The stored history is not touched, a message that keeps its image is the same object, and the text says what left.
    expect(images(history)).toHaveLength(25);
    expect(claude.messages[10]).toBe(history[10]);
    expect(claude.messages[0].content).toEqual([{ type: "text", text: "t0" }, { type: "text", text: "[1 earlier image omitted from the model request]" }]);
    // A caller with a limit of its own (a harness that sends images beside the prompt) names it: the newest stay.
    const ten = c.fns.llm.limitImages({ messages: history, max: 10 });
    expect(images(ten.messages)).toEqual(Array.from({ length: 10 }, (_, i) => `img${i + 15}`));
    expect(c.fns.llm.limitImages({ messages: history, api: "anthropic", max: 30 }).messages).toBe(history);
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

test("an image a tool returned is stored as a file: the row keeps a short ref and every request gets the same image back", async () => {
    const path = join(dir, "shot.png");
    await Bun.write(path, await picture(900, 600));
    const agent = await c.fns.agent.start({ model: "mock:test" });
    agent.scratchpad.mockLLM = { turns: [{ text: "looking", toolCalls: [{ name: "read", args: { path, size: 300 } }] }, { text: "seen" }], defaultText: "done" };
    await c.fns.session.save({ agent });
    await c.fns.agent.run({ agent, userText: "what is on it?" });

    const shown = (await c.fns.images.view({ path, size: 300 })).image;
    const [row] = await c.fns.procs.db.select({ sql: "SELECT idx, content FROM messages WHERE agent_id = ? AND role = 'tool'", params: [agent.id] }) as any[];
    // The row holds no picture: a caption and a ref.
    expect(String(row.content)).not.toContain(shown.data.slice(0, 200));
    expect(String(row.content).length).toBeLessThan(600);
    const stored = (await c.fns.session.getMessages({ id: agent.id })).find((m: any) => m.role === "tool");
    expect(stored.content[0].text).toStartWith(`[image: ${path}] · original 900×600`);
    expect(stored.content[1]).toMatchObject({ type: "image_ref", view: "shown", fileName: "read-shot.png", mimeType: "image/png", width: 300, height: 200 });

    // The file lies in the chat's folder with the bytes the model was given, found by its key.
    const [file] = await c.fns.procs.db.select({ sql: "SELECT * FROM attachments WHERE agent_id = ?", params: [agent.id] }) as any[];
    expect(file).toMatchObject({ id: stored.content[1].attachmentId, message_idx: Number(row.idx), kind: "tool" });
    expect(String(file.blob_key)).toMatch(new RegExp(`^${agent.id}[^/]*/.*-read-shot-[0-9a-f]{8}\\.png$`));
    expect(Buffer.from(await Bun.file(await c.fns.attachments.path({ row: file })).arrayBuffer()).toString("base64")).toBe(shown.data);

    // The next request carries exactly the part the tool returned, and the estimate counts it as that image.
    const request = await c.fns.agent.buildLlmRequest({ agent });
    const sent = request.messages.find((m: any) => m.role === "tool");
    expect(sent.content[1]).toEqual(shown);
    expect(c.fns.compaction.estimateTokens({ messages: [stored] })).toBe(c.fns.compaction.estimateTokens({ messages: [{ role: "tool", content: [stored.content[0], shown] }] }));
    // It is not one of the files a person attached.
    expect(await c.fns.attachments.search({ q: "read-shot" })).toEqual([]);
});

test("keeping tool images never loses a result: the same picture is one file, other parts and failures stay as they came", async () => {
    const agent = await c.fns.agent.start({ model: "mock:test" });
    const image = { type: "image" as const, data: Buffer.from(await picture(40, 30)).toString("base64"), mimeType: "image/png" };
    const odd = { type: "image" as const, data: "AAAA", mimeType: "image/svg+xml" }, text = { type: "text" as const, text: "note" };
    const keep = (messageIdx: number, content: any[]) => c.fns.attachments.keepToolImages({ agentId: agent.id, messageIdx, tool: "eval", content });
    const first = await keep(3, [text, image, odd]);
    expect(first.map((p: any) => p.type)).toEqual(["text", "image_ref", "image"]);
    expect(first[0]).toBe(text);
    expect(first[2]).toBe(odd);
    expect(first[1]).toMatchObject({ view: "shown", fileName: "eval.png" });
    expect(first[1].width).toBeUndefined();
    const second = await keep(5, [image]);
    const rows = await c.fns.procs.db.select({ sql: "SELECT message_idx, blob_key FROM attachments WHERE agent_id = ? ORDER BY message_idx", params: [agent.id] }) as any[];
    expect(rows.map(r => Number(r.message_idx))).toEqual([3, 5]);
    expect(rows[0].blob_key).toBe(rows[1].blob_key);
    // Both refs and an old row that still holds the picture itself give the same request.
    const [sent] = await c.fns.attachments.resolveContent({ messages: [{ role: "tool", content: [first[1], second[0], image] }] });
    expect(sent.content).toEqual([image, image, image]);
    // The store fails: the picture stays in the row.
    c.state.registry.blobs.put = async () => { throw new Error("disk full"); };
    const other = { type: "image" as const, data: Buffer.from(await picture(41, 30)).toString("base64"), mimeType: "image/png" };
    expect(await keep(7, [other])).toEqual([other]);
});
