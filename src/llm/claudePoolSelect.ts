/**
 * Choose the shared current managed Claude subscription and skip exhausted accounts
 *
 * When llm.claudeSubscriptionPool is enabled, preserve one current account in Postgres for every local and relayed Claude subscription call. Compare-and-swap keeps concurrent selectors aligned. Record a failed-account cooldown separately from usage snapshots so late successful responses cannot erase it. Only an explicit usage-endpoint read taken after the cooldown began can shorten it: when that read shows no spent window, the cooldown ends 15 minutes after it began. Does not read tokens or perform inference; expired access tokens remain refreshable. An account whose OAuth login Anthropic refused (llm.accountAuthHealth needsReconnect) is unavailable and reported with needsReconnect until it is signed in again. All accounts blocked returns the earliest eligible reset time.
 * @param opts.preferredAccount Explicit manual choice of a connected, unspent managed account; becomes current for all local chats and inbound relay calls.
 * @param opts.failedAccount Account whose subscription quota was just confirmed exhausted; do not use for generic HTTP throttling or authentication failures.
 * @param opts.resetsAt Confirmed quota reset time in epoch milliseconds for failedAccount; absent or past uses a one-hour cooldown.
 * @param opts.failedModel With failedAccount: only this model id hit its own limit there while the account kept quota; walls the model on that account until resetsAt instead of blocking the account.
 * @param opts.model Model id of the request; each account then also reports modelBlockedUntil for it. Does not change availability or the shared current account.
 * @param opts.now Epoch milliseconds used for deterministic quota-expiry tests; defaults to the current clock.
 * @param opts.readOnly Validate and preview the selection without persisting a current account; incompatible with failedAccount. @default false
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Explicit manual choice of an unspent managed account; changes the shared current account for all local chats and incoming relay requests. */
        preferredAccount?: string;
        /** Account whose subscription quota was just confirmed exhausted; do not use for generic HTTP throttling or authentication failures. */
        failedAccount?: string;
        /** Confirmed quota reset time in epoch milliseconds for failedAccount; absent or past uses a one-hour cooldown. */
        resetsAt?: number | null;
        /** With failedAccount: only this model id hit its own limit there while the account kept quota; walls the model on that account until resetsAt instead of blocking the account. */
        failedModel?: string;
        /** Model id of the request; each account then also reports modelBlockedUntil for it. Does not change availability or the shared current account. */
        model?: string;
        /** Epoch milliseconds used for deterministic quota-expiry tests; defaults to the current clock. */
        now?: number;
        /** Validate and preview without changing the shared current account; cannot report a failure. @default false */
        readOnly?: boolean;
    },
): Promise<{ enabled: boolean; account: string | null; resetsAt: number | null; accounts: Array<{ account: string; available: boolean; resetsAt: number | null; modelBlockedUntil?: number | null; needsReconnect?: boolean }> }> {
    if (opts.readOnly && opts.failedAccount) throw new Error("A read-only Claude selection cannot report a failure");
    if (opts.failedModel !== undefined && (!opts.failedAccount || !opts.failedModel.trim())) throw new Error("A Claude model limit needs a nonempty model and its failed account");
    const enabled = await ctx.fns.settings.get({ module: "llm", scopeType: "global", key: "claudeSubscriptionPool" }) === true;
    if (opts.preferredAccount !== undefined && (!opts.preferredAccount.trim() || opts.failedAccount)) throw new Error("Choose one nonempty Claude account without a failure report");
    if (!enabled) {
        if (opts.preferredAccount) throw new Error("Shared Claude subscription pool is disabled");
        return { enabled: false, account: null, resetsAt: null, accounts: [] };
    }
    const now = opts.now ?? Date.now();
    const currentKey = "llm:claude-pool:current";
    if (opts.failedAccount) {
        // Separate cooldowns prevent a late successful response from erasing a quota failure.
        const until = opts.resetsAt && opts.resetsAt > now ? opts.resetsAt : now + 3_600_000;
        // A model's own cap (Fable weekly limit, 2026-12) leaves the account usable
        // for every other model: wall just that pair, keep the account current.
        const key = opts.failedModel
            ? `llm:claude-pool:model-blocked:${opts.failedAccount}:${opts.failedModel}`
            : `llm:claude-pool:blocked:${opts.failedAccount}`;
        await ctx.fns.procs.db.run({
            sql: "INSERT INTO kv(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = GREATEST(kv.value::bigint, EXCLUDED.value::bigint)::text",
            params: [key, String(Math.ceil(until))],
        });
        if (!opts.failedModel) {
            // When the cooldown began: a usage read taken later may contradict it (see below).
            await ctx.fns.procs.db.run({
                sql: "INSERT INTO kv(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value",
                params: [`llm:claude-pool:blocked-at:${opts.failedAccount}`, String(now)],
            });
        }
        ctx.fns.procs.log.warn({ event: "llm.claude-pool.blocked", account: opts.failedAccount, model: opts.failedModel ?? null, until: new Date(until).toISOString() });
    }
    for (let retry = 0; retry < 12; retry++) {
        // Read current BEFORE inventory: compare-and-swap below rejects concurrent switches.
        const previous = (await ctx.fns.procs.db.select({ sql: "SELECT value FROM kv WHERE key=?", params: [currentKey] }))[0]?.value as string | undefined;
        // An account whose login Anthropic refused needs a new sign-in, not a quota
        // reset: skip it until llm.saveAnthropicOAuth or a good usage read clears it.
        const reconnect = new Set((await ctx.fns.llm.accountAuthHealth({ action: "list" }))
            .filter(h => h.provider === "anthropic-oauth" && h.needsReconnect).map(h => h.account));
        const rows = await ctx.fns.procs.db.select({
            sql: "SELECT c.account, u.value AS usage, b.value AS blocked, ba.value AS \"blockedAt\", w.value AS walled FROM oauth_credentials c LEFT JOIN kv u ON u.key = 'llm:usage:anthropic-oauth:' || c.account LEFT JOIN kv b ON b.key = 'llm:claude-pool:blocked:' || c.account LEFT JOIN kv ba ON ba.key = 'llm:claude-pool:blocked-at:' || c.account LEFT JOIN kv w ON w.key = 'llm:claude-pool:model-blocked:' || c.account || ':' || ? WHERE c.provider=? ORDER BY c.account",
            params: [opts.model ?? "", "anthropic-oauth"],
        });
        if (!rows.length) {
            if (opts.preferredAccount) throw new Error("No managed Claude subscriptions are connected");
            // An enabled but empty pool must never fall back to local CLI credentials.
            return { enabled: true, account: null, resetsAt: null, accounts: [] };
        }
        const accounts = rows.map(row => {
            let snapshot: { updatedAt?: number; source?: string; windows?: Record<string, { usedPercent?: number; resetsAt?: number | null }> } = {};
            if (row.usage) {
                try { snapshot = JSON.parse(row.usage); }
                catch (cause) { throw new Error(`Invalid stored Claude quota for ${row.account}`, { cause }); }
            }
            const spent = Object.values(snapshot.windows ?? {}).filter(w => Number(w.usedPercent) >= 100);
            let blocked = Number(row.blocked) || 0;
            // The provider's own usage read, taken after the cooldown began, shows nothing
            // spent: the 429 that set it was misread (a 4-day block on an 85% account,
            // 2026-12-15) or the quota was reset by hand. Hold it 15 minutes, no longer.
            // Response headers never shorten it: a late success must not erase a failure.
            const blockedAt = Number(row.blockedAt) || 0;
            if (blocked > now && snapshot.source === "usage" && Number(snapshot.updatedAt) > blockedAt && !spent.length) {
                blocked = Math.min(blocked, blockedAt + CONTRADICTED_BLOCK_MS);
            }
            const deadlines = spent.map(w =>
                w.resetsAt ?? (Number(snapshot.updatedAt) || now) + 3_600_000,
            ).filter(at => at > now);
            if (blocked > now) deadlines.push(blocked);
            // Both weekly and five-hour quota must recover before this credential is usable.
            const resetsAt = deadlines.length ? Math.max(...deadlines) : null;
            const signIn = reconnect.has(String(row.account)) ? { needsReconnect: true } : {};
            const available = resetsAt === null && !signIn.needsReconnect;
            if (!opts.model) return { account: String(row.account), available, resetsAt, ...signIn };
            const walled = Number(row.walled) || 0;
            return { account: String(row.account), available, resetsAt, modelBlockedUntil: walled > now ? walled : null, ...signIn };
        });
        const preferred = opts.preferredAccount ? accounts.find(a => a.account === opts.preferredAccount) : undefined;
        if (opts.preferredAccount && preferred?.needsReconnect) throw new Error(`Claude account ${opts.preferredAccount} needs a new sign-in`);
        if (opts.preferredAccount && !preferred?.available) throw new Error(`Claude account ${opts.preferredAccount} is missing or its quota is exhausted`);
        const current = preferred ?? accounts.find(a => a.account === previous && a.available) ?? accounts.find(a => a.available);
        const account = current?.account ?? null;
        const next = account ?? "";
        if (!opts.readOnly && previous !== next) {
            const saved = previous === undefined
                ? await ctx.fns.procs.db.run({ sql: "INSERT INTO kv(key,value) VALUES (?,?) ON CONFLICT(key) DO NOTHING RETURNING key", params: [currentKey, next] })
                : await ctx.fns.procs.db.run({ sql: "UPDATE kv SET value=? WHERE key=? AND value=? RETURNING key", params: [next, currentKey, previous] });
            if (!saved.changes) continue;
        }
        // Accounts waiting for a sign-in have no reset time to wait for.
        const waiting = accounts.filter(a => !a.needsReconnect);
        return { enabled: true, account, resetsAt: account || !waiting.length ? null : Math.min(...waiting.map(a => a.resetsAt ?? now + 3_600_000)), accounts };
    }
    throw new Error("Claude pool selection changed repeatedly; retry the request");
}

/** How long a cooldown outlives a usage read that contradicts it, ms. */
const CONTRADICTED_BLOCK_MS = 15 * 60_000;
