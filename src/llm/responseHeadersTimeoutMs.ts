/**
 * Resolve how long a streaming LLM request waits for the provider's response headers, in milliseconds.
 *
 * The most specific setting wins: agent, then model, then provider, then the global
 * `llm.responseHeadersTimeoutMs` (instance file, database, env `LLM_RESPONSE_HEADERS_TIMEOUT_MS`, declared
 * default 45000). All levels are the same key in module `llm`: scopeType `agent` (scopeId = agent id), `model`
 * (scopeId = model id without the provider prefix, e.g. `gemini-4-carbon`, so it applies through any provider)
 * and `provider` (scopeId = the provider the request actually goes through — `anthropic-oauth` for the shared
 * Claude pool, not `claude-code`). Every value is clamped to 1000…3600000 ms, so a mistyped tiny value cannot
 * make every request fail at once.
 * @param opts.agentId Agent id for a per-agent override.
 * @param opts.model Model id without the provider prefix, for a per-model override.
 * @param opts.provider Resolved provider of the request, for a per-provider override.
 * @param opts.fallback Timeout when nothing valid is configured, in milliseconds. @default 45000 @minimum 1000 @maximum 3600000
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts?: {
        /** Agent id for a per-agent override. */ agentId?: string | null;
        /** Model id without the provider prefix, for a per-model override. */ model?: string | null;
        /** Resolved provider of the request, for a per-provider override. */ provider?: string | null;
        /** Timeout when nothing valid is configured, in milliseconds. @default 45000 @minimum 1000 @maximum 3600000 */ fallback?: number;
    },
): Promise<number> {
    const fallback = clamp(isPositive(opts?.fallback) ? opts!.fallback! : DEFAULT_MS);
    const getNumber = (ctx.fns as any)?.settings?.getNumber;
    if (typeof getNumber !== "function") return fallback;

    const model = String(opts?.model ?? "").trim().replace(/^[^:]*:/, "");
    const scopes: Array<[string, string]> = [
        ["agent", String(opts?.agentId ?? "").trim()],
        ["model", model],
        ["provider", String(opts?.provider ?? "").trim()],
    ];
    for (const [scopeType, scopeId] of scopes) {
        if (!scopeId) continue;
        const value = await getNumber({ module: "llm", scopeType, scopeId, key: "responseHeadersTimeoutMs" });
        if (isPositive(value)) return clamp(value);
    }
    const global = await getNumber({ module: "llm", scopeType: "global", key: "responseHeadersTimeoutMs", fallback });
    return isPositive(global) ? clamp(global) : fallback;
}

const DEFAULT_MS = 45_000;
const MIN_MS = 1_000;
const MAX_MS = 3_600_000;

function clamp(ms: number): number {
    return Math.min(MAX_MS, Math.max(MIN_MS, Math.round(ms)));
}

function isPositive(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
}
