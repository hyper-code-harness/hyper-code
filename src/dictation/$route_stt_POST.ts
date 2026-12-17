/**
 * POST /dictation/stt — a dictation clip from the chat box (16 kHz mono WAV body, x-prompt header) → { text }.
 * The browser never sees the voice server address or the token; dictation.transcribe adds them. Errors keep the
 * server's status (429 busy with Retry-After, 413 too long) so the box can say what happened.
 */
const MAX_BYTES = 44 + 32000 * 30 + 1024;

export default async function (ctx: Context, _session: Session | null, opts: { req: Request; params: Record<string, string> }) {
    const req = opts.req;
    if (!/^audio\/(wav|x-wav|wave)\b/.test(req.headers.get("content-type") ?? "")) return Response.json({ error: "body must be audio/wav" }, { status: 415 });
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return Response.json({ error: "clip longer than 30 s" }, { status: 413 });
    const wav = new Uint8Array(await req.arrayBuffer());
    if (wav.length > MAX_BYTES) return Response.json({ error: "clip longer than 30 s" }, { status: 413 });
    let prompt = "";
    try { prompt = decodeURIComponent(req.headers.get("x-prompt") ?? ""); } catch {}
    try {
        return Response.json(await ctx.fns.dictation.transcribe({ wav, prompt }));
    } catch (e: any) {
        const status = [400, 401, 413, 415, 429, 503].includes(e?.status) ? e.status : 502;
        return Response.json({ error: String(e?.message ?? e) }, { status, headers: e?.retryAfter ? { "retry-after": String(e.retryAfter) } : {} });
    }
}
