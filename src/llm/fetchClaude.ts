/**
 * Send a Claude request through the shared managed subscription pool with quota-only failover
 *
 * Use for local streaming, nonstreaming, compaction and inbound Hyper Claude requests. Outside the pool, Claude Code retries one 401 only when refreshing the rejected bearer returns a different token and the body is replayable. Other providers perform one ordinary connectFetch. With the pool enabled, overrides only authorization, keeps body and headers, records actual account usage, and retries only confirmed exhausted quota before handing out a response. A 429 whose Retry-After exceeds 15 minutes on an account that still has quota is the model's own limit: that model is walled on that account until then and the request moves to the next account; with every account walled the pool raises a model-scoped usage limit. A refused login (token refresh rejected by Anthropic, or a 401 before any answer) marks that account for a new sign-in and sends the request to the next account; every account needing a sign-in raises an auth failure. Never replays a successful stream, rotates on format errors or outages, changes model, or sends managed tokens to a non-Anthropic URL.
 * @param opts.provider Resolved provider; only claude-code and anthropic-oauth may enter the pool.
 * @param opts.account Original credential slot, used only when the pool is disabled. @default default
 * @param opts.url Provider endpoint; pooled credentials are restricted to https://api.anthropic.com/v1/messages.
 * @param opts.init HTTP request with replayable JSON string body, identity headers and optional abort signal; body and model are preserved.
 * @param opts.connectMs Deadline for response headers of each send in milliseconds; non-streaming requests need the whole generation time here. @default 45000 @minimum 1
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Resolved provider; only claude-code and anthropic-oauth may enter the pool. */
        provider: string;
        /** Original credential slot, used only when the pool is disabled. @default default */
        account?: string;
        /** Provider endpoint; pooled credentials are restricted to https://api.anthropic.com/v1/messages. */
        url: string;
        /** HTTP request with replayable JSON string body, identity headers and optional abort signal; body and model are preserved. */
        init: RequestInit;
        /** Deadline for response headers of each send in milliseconds; non-streaming requests need the whole generation time here. @default 45000 @minimum 1 */
        connectMs?: number;
    },
): Promise<{ response: Response; provider: string; account: string; pooled: boolean }> {
    // Observe only physical model sends, after the actual credential is selected.
    // The ledger ignores calls outside its model-operation scope (e.g. quota refresh).
    let model = "unknown";
    if (typeof opts.init.body === "string") {
        try {
            const value = JSON.parse(opts.init.body)?.model;
            if (typeof value === "string") model = value;
        } catch { /* Malformed request bodies remain the provider's validation concern. */ }
    }
    const send = (provider: string, account: string, init: RequestInit): Promise<Response> => {
        const request = () => ctx.fns.llm.connectFetch({ url: opts.url, init, ms: opts.connectMs });
        return typeof ctx.fns.llmUsage?.fetch === "function"
            ? ctx.fns.llmUsage.fetch({ provider, account, model, api: "anthropic", send: request })
            : request();
    };
    const claude = opts.provider === "claude-code" || opts.provider === "anthropic-oauth";
    // Walls are kept per model id; an unparsable body never gets one.
    const wallModel = model === "unknown" ? undefined : model;
    let pool = claude ? await ctx.fns.llm.claudePoolSelect({ model: wallModel }) : null;
    if (!pool?.enabled) {
        const account = opts.account ?? "default";
        // Snapshot before awaiting HTTP: another caller may mutate shared headers
        // while this response is in flight. Recovery must reject what we sent.
        const headers = new Headers(opts.init.headers);
        const rejectedToken = /^Bearer\s+(.+)$/i.exec(headers.get("authorization") ?? "")?.[1];
        const init = opts.provider === "claude-code" ? { ...opts.init, headers: Object.fromEntries(headers) } : opts.init;
        let response = await send(opts.provider, account, init);
        // A 401 rejects this exact bearer, not whichever token is now cached.
        // Keep the original response readable when no replacement is available.
        if (opts.provider === "claude-code" && response.status === 401 && rejectedToken
            && (opts.init.body == null || typeof opts.init.body === "string")) {
            let fresh: string | null;
            try {
                opts.init.signal?.throwIfAborted();
                fresh = await ctx.fns.llm.refreshClaudeCode({ account, rejectedToken });
            } catch (cause) {
                // Cleanup must not mask the refresh/abort failure, even if the stream rejects cancellation.
                try { await response.body?.cancel(); } catch { throw cause; }
                throw cause;
            }
            if (fresh && fresh !== rejectedToken) {
                await response.body?.cancel();
                opts.init.signal?.throwIfAborted();
                const retryHeaders = new Headers(headers);
                retryHeaders.set("authorization", `Bearer ${fresh}`);
                response = await send(opts.provider, account, { ...init, headers: retryHeaders });
            }
        }
        return { response, provider: opts.provider, account, pooled: false };
    }
    if (opts.url !== "https://api.anthropic.com/v1/messages") throw new Error("Claude pool credentials may only be sent to the Anthropic Messages endpoint");
    if (typeof opts.init.body !== "string") throw new Error("Claude pool requires a replayable JSON string body");
    const tried = new Set<string>();
    while (pool.enabled) {
        opts.init.signal?.throwIfAborted();
        if (!pool.account) return await ctx.fns.llm.claudePoolExhausted({ resetsAt: pool.resetsAt, accounts: pool.accounts });
        let account = pool.account;
        // The shared current account serves every model. Only a wall of this model
        // on it sends the request to another account; the current one stays.
        const walled = (a?: { modelBlockedUntil?: number | null }) => (a?.modelBlockedUntil ?? 0) > Date.now();
        if (walled(pool.accounts?.find(a => a.account === account))) {
            const other = pool.accounts.find(a => a.available && !walled(a) && !tried.has(a.account));
            if (!other) {
                // The model returns on an account once both its quota and its wall are clear.
                const back = pool.accounts.map(a => Math.max(a.resetsAt ?? 0, a.modelBlockedUntil ?? 0)).filter(at => at > Date.now());
                return await ctx.fns.llm.claudePoolExhausted({ resetsAt: back.length ? Math.min(...back) : null, model: wallModel, accounts: pool.accounts });
            }
            account = other.account;
        }
        if (tried.has(account)) throw new Error("Claude pool refused to retry an account twice in one request");
        tried.add(account);
        const headers = new Headers(opts.init.headers);
        headers.delete("x-api-key");
        let token: string;
        try { token = await ctx.fns.llm.getAnthropicOAuthToken({ account }); }
        catch (error) {
            // A refused login (getAnthropicOAuthToken marked it for a new sign-in) is
            // not this request's fault: nothing was sent yet, so the next account
            // takes it. Outages of the token service still fail the request as is.
            if ((error as { failure?: types.llm.FailureInfo })?.failure?.kind !== "auth") throw error;
            ctx.fns.procs.log.warn({ event: "llm.claude-pool.auth-lost", account, stage: "refresh" });
            pool = await ctx.fns.llm.claudePoolSelect({ model: wallModel });
            continue;
        }
        headers.set("authorization", `Bearer ${token}`);
        opts.init.signal?.throwIfAborted();
        const response = await send("anthropic-oauth", account, { ...opts.init, headers, redirect: "error" });
        // Observability failure must never turn an accepted response into a replay.
        try { await ctx.fns.llm.recordUsage({ provider: "anthropic-oauth", account, headers: response.headers }); }
        catch (error) { console.error("Claude pool quota recording failed:", error instanceof Error ? error.message : "unknown error"); }
        if (response.ok) return { response, provider: "anthropic-oauth", account, pooled: true };
        const info = ctx.fns.llm.classifyError({ provider: "anthropic-oauth", account, kind: "subscription", status: response.status, body: await response.clone().text(), headers: response.headers });
        if (info.kind === "auth" && response.status === 401) {
            // Anthropic rejected this account's bearer before any answer began: mark it
            // for a new sign-in and send the same request to the next account.
            await response.body?.cancel();
            await ctx.fns.llm.accountAuthHealth({ action: "mark", provider: "anthropic-oauth", account });
            ctx.fns.procs.log.warn({ event: "llm.claude-pool.auth-lost", account, stage: "request", status: response.status });
            pool = await ctx.fns.llm.claudePoolSelect({ model: wallModel });
            continue;
        }
        let exhausted = info.kind === "usage_limit";
        let resetsAt = info.resetsAt ?? null;
        if (info.kind === "rate_limit") {
            // An ordinary 429 is NOT proof of an exhausted subscription. Check authoritative quota.
            let status = await ctx.fns.llm.claudePoolSelect({});
            let quota = status.accounts.find(a => a.account === account);
            if (quota?.available !== false) {
                await ctx.fns.llm.refreshUsage({ provider: "anthropic-oauth", account, accounts: [{ provider: "anthropic-oauth", account }], maxAgeMs: 0, timeoutMs: 2000 });
                status = await ctx.fns.llm.claudePoolSelect({});
                quota = status.accounts.find(a => a.account === account);
            }
            exhausted = quota?.available === false;
            resetsAt = quota?.resetsAt ?? null;
        }
        // A days-long Retry-After on an account that still has quota is this model's
        // own cap (Fable weekly limit, 2026-12): the account windows cannot show it.
        // Returned, it became a silent multi-day retry date in the worker. Wall the
        // model on this account only and try the next account.
        if (!exhausted && info.kind === "rate_limit" && wallModel && (info.retryAfterMs ?? 0) > MODEL_LIMIT_MS) {
            await response.body?.cancel();
            ctx.fns.procs.log.warn({ event: "llm.claude-pool.model-limit", account, model: wallModel, retryAfterMs: info.retryAfterMs });
            pool = await ctx.fns.llm.claudePoolSelect({ failedAccount: account, failedModel: wallModel, resetsAt: Date.now() + info.retryAfterMs!, model: wallModel });
            continue;
        }
        if (!exhausted) return { response, provider: "anthropic-oauth", account, pooled: true };
        // The 429 names one reset moment from its headers, and when the five-hour one is
        // missing that is the weekly one: an account with 85% of its week left was blocked
        // for four days (2026-12-15). Ask the provider which window is actually full.
        let live = false;
        if (info.kind === "usage_limit") {
            // A failed read leaves the 429's own reset moment in charge, as before.
            try {
                const read = await ctx.fns.llm.refreshUsage({ provider: "anthropic-oauth", account, accounts: [{ provider: "anthropic-oauth", account }], maxAgeMs: 0, timeoutMs: 2000, preserveOnFailure: true });
                live = read.some(r => r.provider === "anthropic-oauth" && r.account === account && r.status === "refreshed");
            } catch { live = false; }
        }
        const snapshot = (await ctx.fns.llm.claudePoolSelect({})).accounts.find(a => a.account === account);
        if (live) {
            // A full window decides; none full means the 429 contradicts the provider's own
            // numbers: wait a short while and try the account again.
            const classified = resetsAt;
            resetsAt = snapshot?.resetsAt ?? Date.now() + CONTRADICTED_LIMIT_MS;
            ctx.fns.procs.log.warn({ event: "llm.claude-pool.limit-checked", account, status: response.status, classified: classified ? new Date(classified).toISOString() : null, until: new Date(resetsAt).toISOString(), windowFull: snapshot?.resetsAt != null });
        } else if (snapshot?.resetsAt != null) resetsAt = Math.max(resetsAt ?? 0, snapshot.resetsAt);
        // Close only the failed, not-yet-forwarded response. A successful stream is never replayed.
        await response.body?.cancel();
        pool = await ctx.fns.llm.claudePoolSelect({ failedAccount: account, resetsAt, model: wallModel });
        await ctx.fns.llm.recordUsage({ provider: "anthropic-oauth", account, spent: true, resetsAt: resetsAt ?? Date.now() + 3_600_000 });
    }
    throw new Error("Claude pool was disabled during a quota retry; retry the request");
}

// Longer than the worker's longest automatic backoff (workerLoop MAX_RETRY_DELAY_MS):
// such a Retry-After is a limit to route around, not throttling to wait out.
const MODEL_LIMIT_MS = 15 * 60_000;

/** How long an account waits after a usage-limit 429 that its live quota contradicts, ms. */
const CONTRADICTED_LIMIT_MS = 15 * 60_000;
