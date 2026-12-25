/**
 * Returns the effort levels and thinking modes one Claude model supports, as reported by Anthropic's Models API
 *
 * Use instead of a hand-written table when offering or checking reasoning effort. The catalogue (GET /v1/models) is read
 * with a connected Claude login, kept in memory and in kv, and renewed in the background every 6 hours, so a chat turn
 * waits for the network only when nothing was ever stored, 3 seconds at most. Returns null when the catalogue is
 * unavailable or does not list the model; the caller then uses its own defaults.
 * @param opts.modelId Claude model id without the provider prefix, e.g. claude-opus-4-8.
 * @param opts.provider Provider of the route, whose login is tried first. @default anthropic-oauth
 * @param opts.account Account of the route, whose login is tried first. @default default
 * @param opts.refresh Read the catalogue again now and wait for it. @default false
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Claude model id without the provider prefix, e.g. claude-opus-4-8. */
    modelId: string;
    /** Provider of the route, whose login is tried first. @default anthropic-oauth */
    provider?: string;
    /** Account of the route, whose login is tried first. @default default */
    account?: string;
    /** Read the catalogue again now and wait for it. @default false */
    refresh?: boolean;
}): Promise<{ effort: Array<"low" | "medium" | "high" | "xhigh" | "max">; adaptive: boolean; canDisable: boolean } | null> {
    type Entry = { effort: Array<"low" | "medium" | "high" | "xhigh" | "max">; adaptive: boolean; canDisable: boolean };
    type Catalogue = { at: number; models: Record<string, Entry> };
    const KEY = "claude-model-capabilities", FRESH_MS = 6 * 3_600_000, RETRY_MS = 5 * 60_000;
    const state = ((ctx.state as any).claudeCapabilities ??= {}) as { catalogue?: Catalogue | null; pending?: Promise<void> | null; retryAt?: number };

    if (state.catalogue === undefined) {
        const rows = (await ctx.fns.procs.db.select({ sql: "SELECT value FROM kv WHERE key = ?", params: [KEY] }).catch(() => [])) as any[];
        try { state.catalogue ??= rows[0] ? JSON.parse(rows[0].value) : null; } catch { state.catalogue = null; }
    }
    const renew = () => state.pending ??= load()
        .catch((e: any) => {
            state.retryAt = Date.now() + RETRY_MS;
            ctx.fns.procs.log.warn({ event: "llm.claudeCapabilities.failed", msg: String(e?.message ?? e).slice(0, 200) });
        })
        .finally(() => { state.pending = null; });
    if (opts.refresh) await renew();
    else if (Date.now() - (state.catalogue?.at ?? 0) > FRESH_MS && Date.now() > (state.retryAt ?? 0)) {
        const run = renew();
        if (!state.catalogue) await Promise.race([run, Bun.sleep(3000)]);
    }
    const models = state.catalogue?.models ?? {};
    const id = opts.modelId.toLowerCase();
    // Older models are listed under a dated id: claude-opus-4-5 is claude-opus-4-5-20251101.
    const dated = Object.keys(models).find(k => k.startsWith(id + "-") && /^\d{8}$/.test(k.slice(id.length + 1)));
    return models[id] ?? (dated ? models[dated]! : null);

    async function load(): Promise<void> {
        let failure = "no connected Claude login";
        for (const headers of await logins()) {
            const res = await fetch("https://api.anthropic.com/v1/models?limit=1000", { headers: { "anthropic-version": "2023-06-01", ...headers }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
            if (!res?.ok) { failure = `models API answered ${res?.status ?? "nothing"}`; continue; }
            const body: any = await res.json();
            const found: Record<string, Entry> = {};
            for (const m of body.data ?? []) {
                const c = m.capabilities;
                if (!c?.effort || !c?.thinking) continue;
                found[String(m.id).toLowerCase()] = {
                    effort: c.effort.supported ? (["low", "medium", "high", "xhigh", "max"] as const).filter(k => c.effort[k]?.supported) : [],
                    adaptive: Boolean(c.thinking.types?.adaptive?.supported),
                    canDisable: Boolean(c.thinking.types?.disabled?.supported),
                };
            }
            if (!Object.keys(found).length) { failure = "models API listed no capabilities"; continue; }
            state.catalogue = { at: Date.now(), models: found };
            await ctx.fns.procs.db.run({ sql: "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", params: [KEY, JSON.stringify(state.catalogue)] });
            return;
        }
        throw new Error(failure);
    }
    // Request headers for every login worth trying, the route's own first. A login that can't give a token is skipped.
    async function logins(): Promise<Record<string, string>[]> {
        const bearer = (token: string | null) => token ? { authorization: `Bearer ${token}`, "anthropic-beta": "oauth-2025-04-20" } : null;
        const provider = opts.provider ?? "anthropic-oauth", own = opts.account || "default";
        const rows = (await ctx.fns.procs.db.select({ sql: "SELECT account FROM oauth_credentials WHERE provider = 'anthropic-oauth' ORDER BY account", params: [] }).catch(() => [])) as any[];
        const oauth = rows.map(r => String(r.account)).sort((a, b) => Number(b === own) - Number(a === own));
        const out: Record<string, string>[] = [];
        const add = (h: Record<string, string> | null) => { if (h) out.push(h); };
        if (provider === "anthropic") {
            const key = (await ctx.fns.llm.resolveEndpoint({ model: `anthropic:${opts.modelId}` }).catch(() => null))?.apiKey;
            add(key ? { "x-api-key": String(key) } : null);
        }
        if (provider === "claude-code") add(bearer(await ctx.fns.llm.refreshClaudeCode({ account: own }).catch(() => null)));
        for (const account of oauth) add(bearer(await ctx.fns.llm.getAnthropicOAuthToken({ account }).catch(() => null)));
        return out;
    }
}
