/**
 * Executes one non-tool LLM request through any configured provider. Supports
 * Codex subscription Responses API, OpenAI-compatible APIs, Anthropic, and mock.
 * Claude subscription requests include the required Claude Code system identity
 * without enabling tools or loading an agent transcript. Caller instructions
 * remain a separate system block. Use for runtime synthesis that is not an agent turn. Transient failures are
 * retried on the selected route first; Claude subscription calls then try the
 * same model through the alternate managed OAuth route before models from the
 * `llm.fallbackModels` setting are tried in order.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** User message content. */
        user: string;
        /** Images shown to the model before the text, in this order. The model must accept images. */
        images?: Array<{ data: string; mimeType: string }>;
        /** Optional system instruction. */
        system?: string;
        /** Provider-qualified model; defaults to the configured model. */
        model?: string;
        /** Sampling temperature where supported. */
        temperature?: number;
        /** Maximum output tokens. */
        max_tokens?: number;
        /** Groq GPT-OSS reasoning budget; use low for short completions so reasoning does not consume the whole output limit. Ignored by other providers. */
        groqReasoningEffort?: "low" | "medium" | "high";
        /** OpenRouter reasoning effort for models that require thinking; only sent to OpenRouter. */
        openrouterReasoningEffort?: "minimal" | "low" | "medium" | "high";
        /** OpenAI-style response format, including `json_schema`. */
        response_format?: any;
        /** Disable the configured fallback model chain for this request. @default false */
        noFallback?: boolean;
        /** Stable request/session identifier for subscription providers. */
        sessionId?: string;
        /** Total request deadline across retries; aborts provider HTTP requests and response reads, and is also how long a non-streaming Claude send may wait for the answer. Credential refresh is checked after it returns. Omit for no overall deadline (each Claude send then waits the `llm.callTimeoutMs` setting). @minimum 1 @maximum 3600000 */
        timeoutMs?: number;
        /** Aborts the request, for instance with the Stop signal of the calling tool. */
        signal?: AbortSignal;
    },
): Promise<{ text: string; finishReason: string | null; usage: any; raw: any; model?: string; fallback?: { primary: string; attempted: string[]; attempts: Array<{ model: string; count: number }> } }> {
    if(opts.timeoutMs!==undefined&&(!Number.isInteger(opts.timeoutMs)||opts.timeoutMs<1||opts.timeoutMs>3600000))throw new Error('timeoutMs must be an integer in 1..3600000');
    const limits=[...(opts.timeoutMs===undefined?[]:[AbortSignal.timeout(opts.timeoutMs)]),...(opts.signal?[opts.signal]:[])];
    const signal=limits.length?AbortSignal.any(limits):undefined;
    // A non-streaming Claude request sends headers only when the whole answer is
    // ready, so its header wait is the call's REMAINING budget, not the 45 s
    // stream default (HYP-13). Without a caller budget there is no overall
    // deadline, and every send waits the llm.callTimeoutMs setting.
    const sendWaitMs=opts.timeoutMs===undefined ? await callTimeoutSetting(ctx) : undefined;
    const deadline=opts.timeoutMs===undefined ? undefined : Date.now()+opts.timeoutMs;
    const user = String(opts.user ?? "").trim();
    if (!user) throw new Error("llm.call: user is required");
    let primary = String(opts.model ?? await ctx.fns.settings.modelDefault({})).trim();
    // agy is a whole agent, never a bare model: its side calls go to an ordinary one.
    if (primary.startsWith("agy:")) primary = String(await ctx.fns.settings.get({ module: "harness", scopeType: "global", key: "helperModel" }) || "claude-code:claude-sonnet-5-6");
    if (!primary) throw new Error("llm.call: model is required");
    // A logical call spans model fallback and transport retries; individual sends
    // are recorded below (Claude sends are owned by fetchClaude).
    const invoke = async () => {
        const configuredFallbacks = opts.noFallback ? "" : await (ctx.fns.settings.getString?.({
            module: "llm", scopeType: "global", key: "fallbackModels",
            fallback: "codex:gpt-5.4-mini,kimi-coding:kimi-for-coding",
        }) ?? Promise.resolve(""));
        const alternate = alternateAnthropicModel(primary);
        const models = [primary, ...(alternate ? [alternate] : []), ...String(configuredFallbacks ?? "").split(",").map(x => x.trim()).filter(Boolean)]
            .filter((model, index, all) => all.indexOf(model) === index);
        const attempted: string[] = [];
        const attempts: Array<{ model: string; count: number }> = [];
        let lastError: unknown;
        for (const model of models) {
            attempted.push(model);
            let count = 0;
            try {
                while (true) {
                    count++;
                    try {
                        signal?.throwIfAborted();
                        const result = await callModel(ctx, { ...opts, model, user, signal, deadline, sendWaitMs });
                        attempts.push({ model, count });
                        return attempted.length === 1 && count === 1
                            ? { ...result, model }
                            : { ...result, model, fallback: { primary, attempted, attempts } };
                    } catch (error) {
                        signal?.throwIfAborted();
                        lastError = error;
                        if (count >= 3 || !shouldRetrySameModel(error)) throw error;
                        await Bun.sleep(count === 1 ? 500 : 1_500);
                    }
                }
            } catch (error) {
                signal?.throwIfAborted();
                lastError = error;
                attempts.push({ model, count });
                if (opts.noFallback || !shouldFallback(error) || model === models.at(-1)) throw error;
            }
        }
        throw lastError;
    };
    const accounting = (ctx.fns as any).llmUsage;
    try {
        return await (typeof accounting?.run === "function"
            ? ctx.fns.llmUsage.run({ operation: "call", requestedModel: primary, fn: invoke }) as Promise<Awaited<ReturnType<typeof invoke>>>
            : invoke());
    } catch (error) {
        if (opts.signal?.aborted) throw new Error("llm.call: stopped", { cause: error });
        if (signal?.aborted) throw new Error(`llm.call: timeoutMs ${opts.timeoutMs} exceeded`, { cause: error });
        throw error;
    }
}

async function callModel(ctx: Context, opts: any): Promise<{ text: string; finishReason: string | null; usage: any; raw: any }> {
    const model = String(opts.model).trim();
    const user = String(opts.user).trim();
    const system = String(opts.system ?? "").trim();
    const endpoint = await ctx.fns.llm.resolveEndpoint({ model });

    if (endpoint.api === "mock") return normalizeStructured({ text: user, finishReason: "stop", usage: null, raw: { mock: true } }, opts.response_format);
    // These speak their own protocol; the OpenAI branch below would send the images to an address that cannot take them.
    if (opts.images?.length && !["anthropic", "responses", "openai"].includes(endpoint.api)) throw new Error(`llm.call: images are not supported on ${model}; use a Claude, Codex or OpenAI-compatible model`);
    const result = endpoint.provider === "xai" ? await xaiResponses(ctx, endpoint, { ...opts, user, system })
        : endpoint.api === "responses" ? await responses(ctx, endpoint, { ...opts, user, system })
            : endpoint.api === "anthropic" ? await anthropic(ctx, endpoint, { ...opts, user, system })
                : await openAI(ctx, endpoint, { ...opts, user, system });
    return normalizeStructured(result, opts.response_format);
}

function alternateAnthropicModel(model: string): string | null {
    const match = /^(claude-code|anthropic-oauth)(?:\/([^:]+))?:(.+)$/.exec(model);
    if (!match) return null;
    const provider = match[1]!;
    const account = match[2] ?? "default";
    const modelId = match[3]!;
    if (provider === "claude-code") return `anthropic-oauth:${modelId}`;
    if (account !== "default") return `anthropic-oauth:${modelId}`;
    return `claude-code:${modelId}`;
}

async function callTimeoutSetting(ctx: Context): Promise<number> {
    try {
        const value = Number(await (ctx.fns as any).settings?.getNumber?.({ module: "llm", scopeType: "global", key: "callTimeoutMs", fallback: 300000 }));
        return Number.isFinite(value) && value > 0 ? value : 300000;
    } catch { return 300000; }
}

function shouldRetrySameModel(error: unknown): boolean {
    if ((error as { failure?: types.llm.FailureInfo })?.failure?.provider === "claude-pool") return false;
    const message = String((error as any)?.message ?? error);
    if (/usage_limit_reached|usage limit (?:has been )?reached|quota_exceeded|credits_depleted|out of credits/i.test(message)) return false;
    return /\b429\b|rate.?limit|\b5\d\d\b|timeout|timed out|ETIMEDOUT|ECONNRESET|network|connection (?:reset|refused|closed)|overloaded|service unavailable/i.test(message);
}

function shouldFallback(error: unknown): boolean {
    // Exhausting the pool waits for Claude, never silently changes the requested model.
    if ((error as { failure?: types.llm.FailureInfo })?.failure?.provider === "claude-pool") return false;
    const message = String((error as any)?.message ?? error);
    if (/\b(?:400|401|403|404|409|413|422)\b/.test(message)) return false;
    if (/context_length_exceeded|request_too_large|prompt is too long|exceeds the context|invalid|unsupported|authentication|unauthorized/i.test(message)) return false;
    return /\b429\b|rate.?limit|usage_limit|quota|credits_depleted|\b5\d\d\b|timeout|timed out|ETIMEDOUT|ECONNRESET|network|connection (?:reset|refused|closed)|overloaded|service unavailable|no credentials|unknown provider/i.test(message);
}

async function xaiResponses(ctx: Context, endpoint: any, opts: any) {
    const token = await ctx.fns.llm.getXaiOAuthToken({ account: endpoint.account });
    const body: any = {
        model: endpoint.modelId,
        store: false,
        stream: true,
        instructions: opts.system || "You are a helpful assistant.",
        input: [{ type: "message", role: "user", content: [...(opts.images ?? []).map((i: any) => ({ type: "input_image", image_url: `data:${i.mimeType};base64,${i.data}` })), { type: "input_text", text: opts.user }] }],
        include: ["reasoning.encrypted_content"],
    };
    const format = responsesFormat(opts.response_format);
    if (format) body.text = { format };
    if (opts.max_tokens != null) body.max_output_tokens = opts.max_tokens;
    if (opts.temperature != null) body.temperature = opts.temperature;
    const response = await observeFetch(ctx, endpoint, () => fetch(endpoint.url, {
        signal: opts.signal,
        method: "POST",
        headers: {
            authorization: `Bearer ${token}`,
            accept: "text/event-stream",
            "content-type": "application/json",
            session_id: opts.sessionId || Bun.randomUUIDv7(),
        },
        body: JSON.stringify(body),
    }));
    if (!response.ok) throw new Error(`${endpoint.provider} ${response.status}: ${await response.text()}`);
    const raw: any = await readResponsesSSE(response);
    ctx.fns.llm.refreshUsage?.({ provider: endpoint.provider, account: endpoint.account, maxAgeMs: 60_000 })?.catch(() => undefined);
    return { text: responseText(raw), finishReason: raw.status === "completed" ? "stop" : raw.status ?? null, usage: raw.usage, raw };
}


async function responses(ctx: Context, endpoint: any, opts: any) {
    const token = await ctx.fns.llm.refreshCodex({ account: endpoint.account }) ?? endpoint.apiKey;
    if (!token) throw new Error("codex: no access_token");
    const body: any = {
        model: endpoint.modelId,
        store: false,
        stream: true,
        instructions: opts.system || "You are a helpful assistant.",
        input: [{ type: "message", role: "user", content: [...(opts.images ?? []).map((i: any) => ({ type: "input_image", image_url: `data:${i.mimeType};base64,${i.data}` })), { type: "input_text", text: opts.user }] }],
        text: { verbosity: "low" },
    };
    const format = responsesFormat(opts.response_format);
    if (format) body.text.format = format;
    // ChatGPT Codex backend controls output limits and sampling; neither
    // max_output_tokens nor temperature is accepted by the subscription API.
    const response = await observeFetch(ctx, endpoint, () => fetch(endpoint.url, {
        signal: opts.signal,
        method: "POST",
        headers: {
            authorization: `Bearer ${token}`,
            "chatgpt-account-id": accountId(token),
            originator: "codex_cli_rs",
            "OpenAI-Beta": "responses=experimental",
            "content-type": "application/json",
            session_id: opts.sessionId || Bun.randomUUIDv7(),
        },
        body: JSON.stringify(body),
    }));
    if (!response.ok) throw new Error(`${endpoint.provider} ${response.status}: ${await response.text()}`);
    const raw: any = await readResponsesSSE(response);
    return { text: responseText(raw), finishReason: raw.status === "completed" ? "stop" : raw.status ?? null, usage: raw.usage, raw };
}

async function openAI(ctx: Context, endpoint: any, opts: any) {
    const messages = [...(opts.system ? [{ role: "system", content: opts.system }] : []), { role: "user", content: opts.images?.length ? [...opts.images.map((i: any) => ({ type: "image_url", image_url: { url: `data:${i.mimeType};base64,${i.data}` } })), { type: "text", text: opts.user }] : opts.user }];
    const body: any = { model: endpoint.modelId, messages, stream: false };
    if (opts.temperature != null) body.temperature = opts.temperature;
    if (opts.max_tokens != null) body.max_tokens = opts.max_tokens;
    if (endpoint.provider === "groq" && /^openai\/gpt-oss-(20b|120b)$/.test(endpoint.modelId) && opts.groqReasoningEffort) body.reasoning_effort = opts.groqReasoningEffort;
    if (endpoint.provider === "openrouter" && opts.openrouterReasoningEffort) body.reasoning = { effort: opts.openrouterReasoningEffort, exclude: true };
    if (opts.response_format != null) body.response_format = opts.response_format;
    const send = () => observeFetch(ctx, endpoint, () => fetch(endpoint.url, { signal: opts.signal, method: "POST", headers: { "content-type": "application/json", ...(endpoint.apiKey ? { authorization: `Bearer ${endpoint.apiKey}` } : {}) }, body: JSON.stringify(body) }));
    let response = await send();
    response = await retryWithoutUnsupportedTemperature(response, body, send);
    if (!response.ok) throw new Error(`${endpoint.provider} ${response.status}: ${await response.text()}`);
    const raw: any = await response.json();
    const choice = raw?.choices?.[0] ?? {};
    return { text: String(choice?.message?.content ?? ""), finishReason: choice?.finish_reason ?? null, usage: raw?.usage, raw };
}

async function anthropic(ctx: Context, endpoint: any, opts: any) {
    let apiKey = endpoint.apiKey;
    const headers: Record<string, string> = { "content-type": "application/json", "anthropic-version": "2023-06-01" };
    if (endpoint.provider === "kimi-coding") {
        apiKey = await ctx.fns.llm.refreshKimiCode({ account: endpoint.account }) ?? apiKey;
    } else if (endpoint.provider === "claude-code") {
        apiKey = await ctx.fns.llm.refreshClaudeCode({ account: endpoint.account }) ?? apiKey;
    } else if (endpoint.provider === "anthropic-oauth" && !endpoint.pooled) {
        // Pooled: llm.fetchClaude sets the bearer and skips accounts whose login was refused.
        apiKey = await ctx.fns.llm.getAnthropicOAuthToken({ account: endpoint.account });
    }
    const upstream = endpoint.provider === "hyper" ? (endpoint.upstream ?? "") : endpoint.provider;
    const subscription = upstream === "claude-code" || upstream === "anthropic-oauth";
    if (apiKey) {
        if (subscription || upstream === "kimi-coding" || endpoint.provider === "hyper") headers.authorization = `Bearer ${apiKey}`;
        else headers["x-api-key"] = apiKey;
    }
    if (subscription) {
        const version = await ctx.fns.llm.claudeCodeCliVersion({});
        headers["anthropic-beta"] = ctx.env.CLAUDE_CODE_ANTHROPIC_BETA ?? ["claude-code-20250219", "oauth-2025-04-20", "fine-grained-tool-streaming-2025-05-14", "interleaved-thinking-2025-05-14"].join(",");
        headers["user-agent"] = ctx.env.CLAUDE_CODE_USER_AGENT ?? `claude-cli/${version} (external, sdk-cli)`;
        headers["x-app"] = "cli";
        headers["anthropic-dangerous-direct-browser-access"] = "true";
    }
    if (!apiKey && !endpoint.pooled) throw new Error(`${endpoint.provider}: no credentials`);
    const body: any = { model: endpoint.modelId, max_tokens: opts.max_tokens ?? 2048, messages: [{ role: "user", content: opts.images?.length ? [...opts.images.map((i: any) => ({ type: "image", source: { type: "base64", media_type: i.mimeType, data: i.data } })), { type: "text", text: opts.user }] : opts.user }] };
    if (subscription) {
        // Match the identity required by the working agent transport. Omitting
        // it can produce a misleading 429 even when the subscription has quota.
        body.system = [{ type: "text", text: "You are Claude Code, Anthropic's official CLI for Claude." }];
        if (opts.system) body.system.push({ type: "text", text: opts.system });
    } else if (opts.system) body.system = opts.system;
    if (opts.temperature != null) body.temperature = opts.temperature;
    const send = async () => (await ctx.fns.llm.fetchClaude({ provider: endpoint.provider, account: endpoint.account, url: endpoint.url,
        init: { signal: opts.signal, method: "POST", headers, body: JSON.stringify(body) }, connectMs: opts.deadline !== undefined ? Math.max(1, opts.deadline - Date.now()) : opts.sendWaitMs })).response;
    let response = await send();
    response = await retryWithoutUnsupportedTemperature(response, body, send);
    if (!response.ok) throw new Error(`${endpoint.provider} ${response.status}: ${await response.text()}`);
    const raw: any = await response.json();
    return { text: (raw.content ?? []).filter((x: any) => x.type === "text").map((x: any) => x.text).join(""), finishReason: raw.stop_reason ?? null, usage: raw.usage, raw };
}

// Metadata only: neither request bodies, credentials nor response content enter
// the ledger. Kept optional for small offline transport contexts.
function observeFetch(ctx: Context, endpoint: { provider: string; account?: string; modelId: string; api: string }, send: () => Promise<Response>): Promise<Response> {
    const accounting = (ctx.fns as any).llmUsage;
    return typeof accounting?.fetch === "function"
        ? ctx.fns.llmUsage.fetch({ provider: endpoint.provider, account: endpoint.account ?? "default", model: endpoint.modelId, api: endpoint.api === "responses" ? "responses" : "openai", send })
        : send();
}

async function retryWithoutUnsupportedTemperature(response: Response, body: any, retry: () => Promise<Response>): Promise<Response> {
    if (response.ok || response.status !== 400 || body.temperature == null) return response;
    const detail = await response.text();
    if (!/temperature/i.test(detail) || !/deprecat|not support|unsupported/i.test(detail)) {
        throw new Error(`400: ${detail}`);
    }
    delete body.temperature;
    return retry();
}


async function readResponsesSSE(response: Response): Promise<any> {
    if (!response.body) throw new Error("codex: empty response body");
    const decoder = new TextDecoder();
    let buffer = "";
    let accumulated: any = null;
    for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let boundary: number;
        while ((boundary = buffer.indexOf("\n\n")) >= 0) {
            const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
            const data = frame.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n").trim();
            if (!data || data === "[DONE]") continue;
            let event: any; try { event = JSON.parse(data); } catch { continue; }
            if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
                accumulated ??= { output: [{ type: "message", content: [{ type: "output_text", text: "" }] }] };
                accumulated.output[0].content[0].text += event.delta;
            }
            if (["response.completed", "response.incomplete", "response.failed"].includes(event.type)) {
                const final = event.response ?? {};
                if (accumulated?.output?.[0]?.content?.[0]?.text && !final.output?.length) final.output = accumulated.output;
                return final;
            }
        }
    }
    return accumulated ?? {};
}


function normalizeStructured(result: { text: string; finishReason: string | null; usage: any; raw: any }, format: any) {
    if (!format) return result;
    const cleaned = String(result.text ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    let value: any;
    try { value = JSON.parse(cleaned); } catch { throw new Error("llm.call: provider returned invalid structured JSON"); }
    const schema = format?.type === "json_schema" ? (format.json_schema?.schema ?? format.schema) : null;
    if (schema) {
        if (schema.type === "object" && (!value || Array.isArray(value) || typeof value !== "object")) throw new Error("llm.call: structured response is not an object");
        for (const key of schema.required ?? []) if (!(key in value)) throw new Error(`llm.call: structured response missing ${key}`);
        if (schema.additionalProperties === false) for (const key of Object.keys(value)) if (!(key in (schema.properties ?? {}))) throw new Error(`llm.call: structured response has unknown property ${key}`);
    }
    return { ...result, text: JSON.stringify(value) };
}


function responsesFormat(format: any): any {
    if (!format) return null;
    if (format.type === "json_schema") {
        const value = format.json_schema ?? format;
        return { type: "json_schema", name: value.name ?? "response", strict: value.strict ?? true, schema: value.schema };
    }
    return format.type === "json_object" ? { type: "json_object" } : null;
}
function responseText(raw: any): string {
    if (typeof raw?.output_text === "string") return raw.output_text;
    return (raw?.output ?? []).flatMap((item: any) => item?.content ?? []).map((block: any) => block?.text ?? block?.output_text ?? "").join("");
}
function accountId(token: string): string {
    try { const payload = JSON.parse(Buffer.from(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString()); return payload?.["https://api.openai.com/auth"]?.chatgpt_account_id ?? ""; } catch { return ""; }
}
