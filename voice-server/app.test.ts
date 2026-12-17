import { describe, test, expect } from "bun:test";
import { createApp, wavSeconds } from "./app.ts";
import type { Engine } from "./Engine.ts";

function wav(seconds: number, rate = 16000): Uint8Array {
    const n = Math.round(seconds * rate), b = new Uint8Array(44 + n * 2), v = new DataView(b.buffer);
    const w = (o: number, s: string) => [...s].forEach((c, i) => (b[o + i] = c.charCodeAt(0)));
    w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
    return b;
}
const engine = (transcribe: Engine["transcribe"]): Engine => ({ id: "fake", label: "Fake", kind: "stt", audio: "local", available: async () => true, transcribe });
const post = (app: ReturnType<typeof createApp>, body: Uint8Array, headers: Record<string, string> = {}) =>
    app.fetch(new Request("http://x/stt?engine=fake", { method: "POST", body, headers: { authorization: "Bearer t1", "content-type": "audio/wav", ...headers } }));

describe("voice-server", () => {
    test("wavSeconds accepts 16 kHz mono PCM and refuses the rest", () => {
        expect(wavSeconds(wav(1.5))).toBe(1.5);
        expect(wavSeconds(wav(1, 48000))).toBe("WAV must be PCM 16-bit mono 16 kHz");
        expect(wavSeconds(new Uint8Array(10))).toBe("not a WAV");
    });

    test("needs a token, an audio/wav body and a valid clip", async () => {
        const app = createApp({ tokens: new Map([["t1", "studio"]]), engines: new Map([["fake", engine(async () => ({ text: "ok" }))]]) });
        expect((await app.fetch(new Request("http://x/engines"))).status).toBe(401);
        expect((await post(app, wav(1), { "content-type": "text/plain" })).status).toBe(415);
        expect((await post(app, new Uint8Array(100))).status).toBe(400);
        expect((await post(app, wav(31))).status).toBe(413);
        const ok = await post(app, wav(1), { "x-prompt": encodeURIComponent("Hyper") });
        expect(ok.status).toBe(200);
        expect((await ok.json()).text).toBe("ok");
    });

    test("a failing engine answers 502 to its caller and the next job still runs", async () => {
        let n = 0;
        const app = createApp({ tokens: new Map([["t1", "studio"]]), engines: new Map([["fake", engine(async () => { if (n++ === 0) throw new Error("boom"); return { text: "second" }; })]]) });
        const rejections: unknown[] = [];
        const onRej = (e: unknown) => rejections.push(e);
        process.on("unhandledRejection", onRej);
        const [a, b] = await Promise.all([post(app, wav(1)), post(app, wav(1))]);
        await Bun.sleep(10);
        process.off("unhandledRejection", onRej);
        expect(a.status).toBe(502);
        expect((await b.json()).text).toBe("second");
        expect(rejections).toEqual([]);
    });

    test("a full queue answers 429", async () => {
        let release!: () => void;
        const gate = new Promise<void>(r => (release = r));
        const app = createApp({ queueLimit: 1, tokens: new Map([["t1", "studio"]]), engines: new Map([["fake", engine(async () => { await gate; return { text: "x" }; })]]) });
        const first = post(app, wav(1));
        await Bun.sleep(5);
        expect((await post(app, wav(1))).status).toBe(429);
        release();
        expect((await first).status).toBe(200);
    });
});
