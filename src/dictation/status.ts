/**
 * Reports whether dictation can work: the voice server's health, the engines this Hyper's token may use and the settings in effect.
 *
 * Use to check the setup after pointing dictation.serverUrl at a new server or storing a token. Never returns the token.
 */
export default async function (ctx: Context, _session: Session | null, _opts: {}): Promise<{
    url: string; engine: string; ok: boolean; tokenSet: boolean; engines: { id: string; label: string; available: boolean }[]; error?: string;
}> {
    const url = ((await ctx.fns.settings.getString({ module: "dictation", scopeType: "global", key: "serverUrl" })) || "http://127.0.0.1:8900").replace(/\/+$/, "");
    const engine = (await ctx.fns.settings.getString({ module: "dictation", scopeType: "global", key: "engine" })) || "whisper.turbo";
    const ref = (await ctx.fns.settings.getString({ module: "dictation", scopeType: "global", key: "tokenRef" })) || "secret://voice/token";
    const token = await ctx.fns.secrets.get({ ref }).catch(() => "");
    try {
        const u = new URL(url);
        if (u.protocol !== "https:" && !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)) throw new Error("voice server must be https unless it is on this machine");
        const h: any = await (await fetch(`${url}/health`, { signal: AbortSignal.timeout(3000) })).json();
        const r = await fetch(`${url}/engines`, { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(5000) });
        const j: any = await r.json().catch(() => ({}));
        if (!r.ok) return { url, engine, ok: false, tokenSet: !!token, engines: [], error: j.error ?? `HTTP ${r.status}` };
        return { url, engine, ok: !!h.ok, tokenSet: !!token, engines: (j.stt ?? []).map((e: any) => ({ id: e.id, label: e.label, available: !!e.available })) };
    } catch (e: any) {
        return { url, engine, ok: false, tokenSet: !!token, engines: [], error: String(e?.message ?? e) };
    }
}
