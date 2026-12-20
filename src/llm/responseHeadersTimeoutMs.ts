/**
 * Resolves the response-header timeout in milliseconds for a streaming LLM request.
 *
 * Precedence: per-agent override (`module="llm", scopeType="agent"`), then
 * per-provider override (`module="llm", scopeType="provider"`), then the global
 * `llm.responseHeadersTimeoutMs` setting (instance file, DB, env
 * `LLM_RESPONSE_HEADERS_TIMEOUT_MS`, or declared default 45000).
 * @param opts.agentId Optional agent id for per-agent overrides.
 * @param opts.provider Optional provider name for per-provider overrides.
 * @param opts.fallback Fallback timeout in milliseconds when no valid setting is found. @default 45000 @minimum 1
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts?: {
        /** Optional agent id for per-agent overrides. */ agentId?: string | null;
        /** Optional provider name for per-provider overrides. */ provider?: string | null;
        /** Fallback timeout in milliseconds when no valid setting is found. @default 45000 @minimum 1 */ fallback?: number;
    },
): Promise<number> {
    const fallback = validPositiveMs(opts?.fallback) ? opts!.fallback! : 45_000;
    const getNumber = (ctx.fns as any)?.settings?.getNumber;
    if (typeof getNumber !== "function") return fallback;

    const agentId = String(opts?.agentId ?? "").trim();
    if (agentId) {
        const perAgent = await getNumber({
            module: "llm",
            scopeType: "agent",
            scopeId: agentId,
            key: "responseHeadersTimeoutMs",
        });
        if (validPositiveMs(perAgent)) return perAgent;
    }

    const provider = String(opts?.provider ?? "").trim();
    if (provider) {
        const perProvider = await getNumber({
            module: "llm",
            scopeType: "provider",
            scopeId: provider,
            key: "responseHeadersTimeoutMs",
        });
        if (validPositiveMs(perProvider)) return perProvider;
    }

    const globalMs = await getNumber({
        module: "llm",
        scopeType: "global",
        key: "responseHeadersTimeoutMs",
        fallback,
    });
    return validPositiveMs(globalMs) ? globalMs : fallback;
}

function validPositiveMs(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
}
