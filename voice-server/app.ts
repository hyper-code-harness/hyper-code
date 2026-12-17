// The voice server's request handler, separate from serve.ts so tests can drive it with fake engines.
import type { Engine } from "./Engine.ts";

export type AppOptions = {
    /** token → client name */
    tokens: Map<string, string>;
    engines: Map<string, Engine>;
    /** Longest clip accepted, seconds. @default 30 */
    maxSeconds?: number;
    /** Jobs waiting per engine before 429. @default 8 */
    queueLimit?: number;
    /** One transcription may take this long. @default 60000 */
    timeoutMs?: number;
};

const LANGS = new Set(["ru", "en", "auto"]);

/** Checks a WAV is PCM 16-bit mono 16 kHz and returns its length in seconds, or the reason it is not. */
export function wavSeconds(b: Uint8Array): number | string {
    if (b.length < 44) return "not a WAV";
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const tag = (o: number) => String.fromCharCode(b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!);
    if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return "not a WAV";
    let o = 12, fmt = false, data = -1;
    while (o + 8 <= b.length) {
        const id = tag(o), size = v.getUint32(o + 4, true);
        if (id === "fmt ") {
            if (v.getUint16(o + 8, true) !== 1 || v.getUint16(o + 10, true) !== 1 || v.getUint32(o + 12, true) !== 16000 || v.getUint16(o + 22, true) !== 16)
                return "WAV must be PCM 16-bit mono 16 kHz";
            fmt = true;
        } else if (id === "data") { data = Math.min(size, b.length - o - 8); break; }
        o += 8 + size + (size & 1);
    }
    if (!fmt || data < 0) return "not a WAV";
    return data / 32000;
}

/** One queue per engine: jobs run one after another; a failed job rejects only its own caller. */
class Queue {
    private tail: Promise<void> = Promise.resolve();
    waiting = 0;
    run<T>(job: () => Promise<T>): Promise<T> {
        this.waiting++;
        const p = this.tail.then(job);
        this.tail = p.then(() => {}, () => {});
        return p.finally(() => { this.waiting--; });
    }
}

export function createApp(o: AppOptions) {
    const maxSeconds = o.maxSeconds ?? 30, queueLimit = o.queueLimit ?? 8, timeoutMs = o.timeoutMs ?? 60_000;
    const maxBytes = 44 + 32000 * maxSeconds + 1024;
    const queues = new Map<string, Queue>();
    const usage = new Map<string, { sttSeconds: number; calls: number }>();
    const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers });
    const queueOf = (id: string) => { let q = queues.get(id); if (!q) queues.set(id, q = new Queue()); return q; };

    async function fetch(req: Request): Promise<Response> {
        const url = new URL(req.url);
        if (url.pathname === "/health") {
            return json({ ok: true, engines: [...o.engines.keys()], queue: [...queues.values()].reduce((a, q) => a + q.waiting, 0) });
        }
        const h = req.headers.get("authorization") ?? "";
        const who = h.startsWith("Bearer ") ? o.tokens.get(h.slice(7).trim()) : undefined;
        if (!who) return json({ error: "unauthorized" }, 401);
        if (url.pathname === "/engines" && req.method === "GET") {
            const list = await Promise.all([...o.engines.values()].map(async e => ({ id: e.id, label: e.label, kind: e.kind, audio: e.audio, available: await e.available().catch(() => false) })));
            return json({ stt: list });
        }
        if (url.pathname === "/usage" && req.method === "GET") return json({ client: who, ...(usage.get(who) ?? { sttSeconds: 0, calls: 0 }) });
        if (url.pathname !== "/stt" || req.method !== "POST") return json({ error: "not found" }, 404);

        const id = url.searchParams.get("engine") || "whisper.turbo";
        const language = url.searchParams.get("language") || "ru";
        if (!LANGS.has(language)) return json({ error: "language must be ru, en or auto" }, 400);
        const engine = o.engines.get(id);
        if (!engine) return json({ error: `unknown engine ${id}` }, 400);
        const type = req.headers.get("content-type") ?? "";
        if (!/^audio\/(wav|x-wav|wave)\b/.test(type)) return json({ error: "body must be audio/wav" }, 415);
        if (Number(req.headers.get("content-length") ?? 0) > maxBytes) return json({ error: `clip longer than ${maxSeconds} s` }, 413);
        const wav = new Uint8Array(await req.arrayBuffer());
        if (wav.length > maxBytes) return json({ error: `clip longer than ${maxSeconds} s` }, 413);
        const seconds = wavSeconds(wav);
        if (typeof seconds === "string") return json({ error: seconds }, 400);
        if (seconds <= 0) return json({ error: "empty clip" }, 400);
        if (seconds > maxSeconds) return json({ error: `clip longer than ${maxSeconds} s` }, 413);
        if (!(await engine.available().catch(() => false))) return json({ error: `engine ${id} is not available` }, 503);
        // Check the limit and take the place with no await in between, or parallel requests all pass the check.
        const q = queueOf(id);
        if (q.waiting >= queueLimit) return json({ error: "busy" }, 429, { "retry-after": "2" });
        let prompt = "";
        try { prompt = decodeURIComponent(req.headers.get("x-prompt") ?? "").slice(0, 220); } catch {}
        const t = performance.now();
        try {
            const out = await q.run(async () => {
                if (req.signal.aborted) throw new Error("cancelled");
                const signal = AbortSignal.any([req.signal, AbortSignal.timeout(timeoutMs)]);
                return await engine.transcribe({ wav, language, prompt, signal });
            });
            const u = usage.get(who) ?? { sttSeconds: 0, calls: 0 };
            u.sttSeconds += seconds; u.calls++; usage.set(who, u);
            return json({ text: String(out.text ?? ""), engine: id, ms: Math.round(performance.now() - t) });
        } catch (e: any) {
            console.warn(`voice-server: ${id}: ${e?.message ?? e}`);
            return json({ error: e?.name === "TimeoutError" ? "engine timed out" : "engine failed" }, 502);
        }
    }
    return { fetch };
}
