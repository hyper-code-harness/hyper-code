import { describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { mkTestCtx } from "../_testCtx.entry";

const Image: any = (Bun as any).Image;
// Synthetic grey PNG of a given size, built in the test (no fixture files):
// signature + IHDR + one zlib IDAT of filter-0 rows + IEND.
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type: string, data: Uint8Array): Buffer {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4, "latin1"); Buffer.from(data).copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
}
async function png(width: number, height: number): Promise<string> {
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 0;
    const raw = new Uint8Array((width + 1) * height).fill(180); for (let y = 0; y < height; y++) raw[y * (width + 1)] = 0;
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", new Uint8Array())]).toString("base64");
}
async function size(data: string) { const m = await new Image(Buffer.from(data, "base64")).metadata(); return [m.width, m.height]; }
const toolMsg = (data: string) => ({ role: "tool", tool_call_id: "t1", content: [{ type: "text", text: "[image: deck.png]" }, { type: "image", data, mimeType: "image/png" }] });

describe.skipIf(typeof Image !== "function")("llm.fitImages", () => {
    test("tall image from a tool result (incident 3376x9032) is downscaled proportionally; input untouched", async () => {
        const ctx: any = await mkTestCtx();
        const data = await png(3376, 9032);
        const messages = [{ role: "user", content: "hi" }, toolMsg(data)];
        const snapshot = structuredClone(messages);
        const r = await ctx.fns.llm.fitImages({ messages });
        expect(r.resized).toBe(1);
        expect(messages).toEqual(snapshot);
        expect(r.messages[0]).toBe(messages[0]);
        const [w, h] = await size(r.messages[1].content[1].data);
        expect(h).toBe(2000);
        expect(Math.abs(w / h - 3376 / 9032)).toBeLessThan(0.01);
        expect(r.messages[1].content[0]).toEqual(messages[1]!.content[0]);
    });

    test("a repeated turn with the same old image is fitted again (from cache) and the history stays original", async () => {
        const ctx: any = await mkTestCtx();
        const history = [toolMsg(await png(100, 9000)), { role: "user", content: "next turn" }];
        const snapshot = structuredClone(history);
        const first = await ctx.fns.llm.fitImages({ messages: history });
        const second = await ctx.fns.llm.fitImages({ messages: [...history, { role: "user", content: "and another" }] });
        expect(second.resized).toBe(1);
        expect(second.messages[0].content[1].data).toBe(first.messages[0].content[1].data);
        expect((await size(second.messages[0].content[1].data))[1]).toBe(2000);
        expect(history).toEqual(snapshot);
    });

    test("wide image in a user message is downscaled", async () => {
        const ctx: any = await mkTestCtx();
        const r = await ctx.fns.llm.fitImages({ messages: [{ role: "user", content: [{ type: "text", text: "look" }, { type: "image", data: await png(9000, 40), mimeType: "image/png" }] }] });
        const [w, h] = await size(r.messages[0].content[1].data);
        expect(w).toBe(2000);
        expect(h).toBeLessThanOrEqual(10);
    });

    test("an image within limits is passed through by identity", async () => {
        const ctx: any = await mkTestCtx();
        const messages = [toolMsg(await png(1200, 800))];
        const r = await ctx.fns.llm.fitImages({ messages });
        expect(r.resized + r.omitted).toBe(0);
        expect(r.messages[0]).toBe(messages[0]);
    });

    test("an undecodable image becomes an explanatory text part instead of failing the request", async () => {
        const ctx: any = await mkTestCtx();
        const r = await ctx.fns.llm.fitImages({ messages: [toolMsg(Buffer.from("not an image").toString("base64"))] });
        expect(r.omitted).toBe(1);
        expect(r.messages[0].content[1].type).toBe("text");
        expect(r.messages[0].content[1].text).toContain("image omitted");
    });

    test("toAnthropicMessages after fitting carries no side over 8000 px", async () => {
        const ctx: any = await mkTestCtx();
        const r = await ctx.fns.llm.fitImages({ messages: [{ role: "user", content: "x" }, { role: "assistant", content: "", tool_calls: [{ id: "t1", name: "read", args: {} }] }, toolMsg(await png(100, 8500))] });
        const out = ctx.fns.llm.toAnthropicMessages({ messages: r.messages });
        const images = out.flatMap((m: any) => m.content).filter((b: any) => b.type === "image");
        expect(images.length).toBe(1);
        for (const b of images) for (const side of await size(b.source.data)) expect(side).toBeLessThanOrEqual(8000);
    });
});
