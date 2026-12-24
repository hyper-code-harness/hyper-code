// Parse agent.model "provider:modelId" → {url, apiKey, modelId, provider, api}.
// "modelId" without prefix defaults to provider "lmstudio".
//
// An optional account segment selects WHICH credential of that provider to use:
// "codex/personal:gpt-5.6-sol". Omitted means account "default" — the historical
// single-credential behaviour, unchanged. Quota belongs to a subscription
// account, not to a provider, so parking and usage tracking key on both.
/**
 * Parse agent.model "provider[/account]:modelId" into a callable endpoint.
 * With llm.claudeSubscriptionPool enabled, all local Claude subscriptions use the
 * shared current managed account; API-key and remote Hyper routes stay unchanged.
 * @param opts.model Model identifier.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
        /** Model identifier to use. */ model: string }): Promise<{
    url: string;
    apiKey: string | null;
    modelId: string;
    provider: string;
    account: string;
    kind: "subscription" | "api" | "local";
    api: "openai" | "anthropic" | "responses" | "cursor" | "mock" | "interactions" | "harness";
    /** For hyper/<node> models: the provider the node uses upstream (e.g. claude-code). */
    upstream?: string;
    /** True when the shared Claude pool serves this call: llm.fetchClaude chooses the account and its bearer, so callers must not fetch a token first. */
    pooled?: boolean;
}> {
    const model = opts.model;
    const m = /^([a-z][\w\-]*)(?:\/([\w\-.]+))?:(.+)$/.exec(model);
    let provider = m ? m[1]! : "lmstudio";
    let account = (m?.[2] ?? "default");
    const modelId = m ? m[3]! : model;
    // hyper/<node>:<model> — another Hyper relays the call through its own
    // provider (docs/hyper-node.md). The wire api and billing kind come from the
    // node's cached catalogue; the bearer is our client token for that node.
    if (provider === "hyper") {
        const node = await ctx.fns.node.get({ name: account });
        if (!node || !node.enabled) throw new Error(`hyper node not configured: ${account}`);
        const entry = node.catalog?.find((e) => e.id === modelId);
        if (!entry) throw new Error(`hyper/${account} does not offer model ${modelId}`);
        const path = entry.api === "openai" ? "chat" : entry.api;
        return { url: `${node.url}/${path}`, apiKey: await ctx.fns.node.token({ name: account }), modelId, provider, account, kind: entry.kind, api: entry.api, upstream: entry.provider };
    }
    // Explicit account names also follow the shared pool when opted in.
    let pooled = false;
    if (provider === "claude-code" || provider === "anthropic-oauth") {
        const pool = await ctx.fns.llm.claudePoolSelect({});
        if (pool.enabled) {
            if (!pool.account) return await ctx.fns.llm.claudePoolExhausted({ resetsAt: pool.resetsAt, accounts: pool.accounts });
            provider = "anthropic-oauth";
            account = pool.account;
            pooled = true;
        }
    }
    const p = PROVIDERS[provider];
    if (!p) throw new Error(`unknown provider: ${provider}`);

    // baseUrl + apiKey come from the provider's resolveBaseUrl/resolveApiKey,
    // which themselves consult declared settings (src/llm/$setting_*.ts).
    const baseUrl = await p.resolveBaseUrl(ctx);
    const apiKey = p.resolveApiKey ? await p.resolveApiKey(ctx, account) : null;
    // OpenAI's GPT-6 family uses the native Responses API; older OpenAI models
    // remain on Chat Completions for backwards compatibility.
    const api = provider === "openai" && /^gpt-6(?:\.|-|$)/i.test(modelId) ? "responses" : p.api;
    const url = api === "anthropic" ? `${baseUrl}/v1/messages`
        : api === "interactions" ? `${baseUrl}/interactions:createPerUserQuota`
        : api === "responses" ? `${baseUrl}/responses`
            : `${baseUrl}/chat/completions`;
    return { url, apiKey, modelId, provider, account, kind: p.kind, api, ...(pooled ? { pooled } : {}) };
}

type ProviderConfig = {
    api: "openai" | "anthropic" | "responses" | "cursor" | "mock" | "interactions" | "harness";
    // subscription = fixed quota per rolling window; a 429 means "wait until it
    // resets", money cannot fix it, so agents get parked. api = pay-per-token;
    // a 429 is short throttling and stays a normal retry. local = no limits.
    kind: "subscription" | "api" | "local";
    resolveBaseUrl: (ctx: Context) => string | Promise<string>;
    resolveApiKey?: (ctx: Context, account: string) => string | null | Promise<string | null>;
};

// Secret declarations contain either a provider reference (env://, op://) or a
// legacy literal. Resolution is centralized in the secrets namespace.
const declaredSecret = (key: string) => async (ctx: Context): Promise<string | null> => {
    return ctx.fns.secrets.resolveSetting({ module: 'llm', scopeType: 'global', key });
};

const declaredString = (key: string) => async (ctx: Context): Promise<string | null> => {
    const v = await ctx.fns.settings.getString({ module: 'llm', scopeType: 'global', key });
    return (typeof v === 'string' && v) ? v : null;
};

const PROVIDERS: Record<string, ProviderConfig> = {
    lmstudio: {
        api: "openai",
        kind: "local",
        // src/llm/$setting_lmstudioBaseUrl.ts handles env LMSTUDIO_URL → default.
        resolveBaseUrl: async (ctx) => ((await declaredString('lmstudioBaseUrl')(ctx)) ?? 'http://localhost:1234') + '/v1',
    },
    kimi: {
        // Moonshot-AI OpenAI-compat (NOT the kimi.com/coding subscription — use kimi-coding: for that)
        api: "openai",
        kind: "api",
        resolveBaseUrl: () => "https://api.moonshot.ai/v1",
        resolveApiKey: declaredSecret('kimiApiKey'),
    },
    "kimi-coding": {
        // Kimi coding subscription — Anthropic-messages protocol.
        // Share bounded refresh and failure cooldowns with inference and model discovery.
        api: "anthropic",
        kind: "subscription",
        resolveBaseUrl: () => "https://api.kimi.com/coding",
        resolveApiKey: (ctx, account) => ctx.fns.llm.refreshKimiCode({ account }),
    },
    anthropic: {
        api: "anthropic",
        kind: "api",
        resolveBaseUrl: () => "https://api.anthropic.com",
        resolveApiKey: declaredSecret('anthropicApiKey'),
    },
    "claude-code": {
        // Anthropic subscription via the Claude Code CLI's keychain entry.
        // Token is fetched/refreshed in streamAnthropic at request time.
        api: "anthropic",
        kind: "subscription",
        resolveBaseUrl: () => "https://api.anthropic.com",
        resolveApiKey: () => null,
    },
    "anthropic-oauth": {
        // Managed Claude Pro/Max OAuth. Decryption + refresh happen lazily in
        // streamAnthropic, immediately before the request.
        api: "anthropic",
        kind: "subscription",
        resolveBaseUrl: () => "https://api.anthropic.com",
        resolveApiKey: () => null,
    },
    "google-ultra": {
        // Google AI Ultra plan via Google OAuth + DPoP; the Interactions API on the plan's per-user quota.
        // The access token is decrypted/refreshed lazily by streamGoogleUltra.
        api: "interactions",
        kind: "subscription",
        resolveBaseUrl: async (ctx) => (await ctx.fns.llm.googleUltraConfig({})).baseUrl,
        resolveApiKey: () => null,
    },
    xai: {
        // SuperGrok / X Premium subscription via xAI Device OAuth.
        // The access token is decrypted/refreshed lazily by streamXai.
        api: "responses",
        kind: "subscription",
        resolveBaseUrl: () => "https://api.x.ai/v1",
        resolveApiKey: () => null,
    },

    cursor: {
        // Cursor subscription through the official @cursor/sdk local runtime.
        // Not an HTTP endpoint at all: the SDK speaks its own protocol from
        // inside this process, so the URL is informational. harness.turn runs
        // it as a whole agent, see src/harness/cursor.ts.
        api: "harness",
        kind: "subscription",
        resolveBaseUrl: () => "https://api.cursor.com",
        resolveApiKey: declaredSecret('cursorApiKey'),
    },

    agy: {
        // Google's Antigravity CLI as a whole agent with its own loop and
        // tools, run by harness.turn over ACP. It keeps its own sign-in.
        api: "harness",
        kind: "subscription",
        resolveBaseUrl: () => "acp://local",
    },

    openai: {
        api: "openai",
        kind: "api",
        resolveBaseUrl: () => "https://api.openai.com/v1",
        resolveApiKey: declaredSecret('openaiApiKey'),
    },
    groq: {
        api: "openai",
        kind: "api",
        resolveBaseUrl: () => "https://api.groq.com/openai/v1",
        resolveApiKey: declaredSecret('groqApiKey'),
    },
    openrouter: {
        api: "openai",
        kind: "api",
        resolveBaseUrl: () => "https://openrouter.ai/api/v1",
        resolveApiKey: declaredSecret('openrouterApiKey'),
    },
    mock: {
        api: "mock",
        kind: "local",
        resolveBaseUrl: () => "mock://local",
    },
    codex: {
        // OpenAI ChatGPT subscription via Codex backend (Responses API).
        // Uses ~/.codex/auth.json (same file `codex` CLI maintains).
        // streamCodex() always re-asks refreshCodex() right before sending,
        // so an expired access_token here is fine — it gets refreshed there.
        api: "responses",
        kind: "subscription",
        resolveBaseUrl: () => "https://chatgpt.com/backend-api/codex",
        resolveApiKey: (ctx, account) => {
            try {
                const { readFileSync } = require("node:fs");
                const { file } = ctx.fns.llm.accountCredentialPath({ provider: "codex", account });
                const raw = readFileSync(file!, "utf8");
                return JSON.parse(raw)?.tokens?.access_token ?? null;
            } catch { return null; }
        },
    },
};
