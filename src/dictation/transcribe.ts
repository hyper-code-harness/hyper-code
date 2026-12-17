/**
 * Transcribes one dictation clip through the voice server (voice-server/serve.ts) with this Hyper's token.
 *
 * Use for speech typed into a chat: the browser posts a 16 kHz mono WAV to POST /dictation/stt, which calls this.
 * The server address, engine and language come from the dictation.* settings; nothing is stored here or there.
 * @param opts.wav 16 kHz mono 16-bit WAV, up to 30 s.
 * @param opts.prompt Earlier text and terms that help the engine, up to 220 characters.
 * @param opts.language Overrides the dictation.language setting (ru, en or auto).
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** 16 kHz mono 16-bit WAV, up to 30 s. */
    wav: Uint8Array;
    /** Earlier text and terms that help the engine, up to 220 characters. */
    prompt?: string;
    /** Overrides the dictation.language setting (ru, en or auto). */
    language?: string;
}): Promise<{ text: string; engine: string; ms: number }> {
    const base = ((await ctx.fns.settings.getString({ module: "dictation", scopeType: "global", key: "serverUrl" })) || "http://127.0.0.1:8900").replace(/\/+$/, "");
    const engine = (await ctx.fns.settings.getString({ module: "dictation", scopeType: "global", key: "engine" })) || "whisper.turbo";
    const language = opts.language || (await ctx.fns.settings.getString({ module: "dictation", scopeType: "global", key: "language" })) || "ru";
    const ref = (await ctx.fns.settings.getString({ module: "dictation", scopeType: "global", key: "tokenRef" })) || "secret://voice/token";
    const token = await ctx.fns.secrets.get({ ref }).catch(() => "");
    if (!token) throw new Error(`no voice server token: store it at ${ref}`);
    const url = new URL(base);
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !loopback) throw new Error("voice server must be https unless it is on this machine");
    const q = new URLSearchParams({ engine, language });
    let r: Response;
    try {
        r = await fetch(`${base}/stt?${q}`, {
            method: "POST",
            headers: { "content-type": "audio/wav", authorization: `Bearer ${token}`, "x-prompt": encodeURIComponent(String(opts.prompt ?? "").slice(0, 220)) },
            body: opts.wav,
            redirect: "error",
            signal: AbortSignal.timeout(60_000),
        });
    } catch (e: any) {
        throw new Error(`voice server unreachable at ${base}: ${String(e?.message ?? e)}`);
    }
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw Object.assign(new Error(`voice server: ${j.error ?? `HTTP ${r.status}`}`), { status: r.status, retryAfter: r.headers.get("retry-after") });
    return { text: String(j.text ?? ""), engine: String(j.engine ?? engine), ms: Number(j.ms ?? 0) };
}
