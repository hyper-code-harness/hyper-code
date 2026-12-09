type BraveWebResult = {
    title?: string;
    url?: string;
    description?: string;
    age?: string;
    page_age?: string;
    language?: string;
    family_friendly?: boolean;
    profile?: { long_name?: string };
    extra_snippets?: string[];
};

type BraveResponse = {
    type?: string;
    query?: { original?: string; altered?: string; spellcheck_off?: boolean; show_strict_warning?: boolean };
    web?: { type?: string; results?: BraveWebResult[]; family_friendly?: boolean };
    mixed?: unknown;
    news?: unknown;
    videos?: unknown;
    infobox?: unknown;
    locations?: unknown;
    discussions?: unknown;
};

type SearchResult = {
    title: string;
    url: string;
    description: string;
    age: string | null;
    pageAge: string | null;
    language: string | null;
    familyFriendly: boolean | null;
    profile: string | null;
    extraSnippets: string[];
};

/**
 * Low-level search of Brave's web index with provider-specific filters and the unmodified API response.
 *
 * Prefer websearch.search for ordinary web discovery. Use this function when Brave-specific filters, pagination, extra snippets, or the raw provider response are required.
 *
 * @param opts.query Search query sent to Brave Web Search.
 * @param opts.count Maximum number of results requested from Brave. @default 10 @minimum 1 @maximum 20
 * @param opts.country Two-letter country code used to localize ranking, such as `US` or `PT`.
 * @param opts.searchLang ISO language code for result content, such as `en` or `ru`.
 * @param opts.uiLang Locale for Brave-provided UI strings, such as `en-US`.
 * @param opts.freshness Recency filter: `pd`, `pw`, `pm`, `py`, or a Brave custom date range.
 * @param opts.safeSearch Adult-content filtering level. @default moderate
 * @param opts.offset Zero-based result-page offset supported by Brave. @default 0 @minimum 0 @maximum 9
 * @param opts.extraSnippets Ask Brave to include additional matching snippets. @default false
 * @param opts.source Who asked, recorded in the spend journal; defaults to the calling agent or `direct`.
 *
 * Every HTTP request to Brave is journaled in `brave.calls` (query, status, billed, error code, duration, source, agent); `brave.usage` sums it.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Search query sent to Brave Web Search. */
        query: string;
        /** Maximum number of results requested from Brave. @default 10 @minimum 1 @maximum 20 */
        count?: number;
        /** Two-letter country code used to localize ranking, such as `US` or `PT`. */
        country?: string;
        /** ISO language code for result content, such as `en` or `ru`. */
        searchLang?: string;
        /** Locale for Brave-provided UI strings, such as `en-US`. */
        uiLang?: string;
        /** Recency filter: `pd`, `pw`, `pm`, `py`, or a Brave custom date range. */
        freshness?: string;
        /** Adult-content filtering level. @default moderate */
        safeSearch?: 'off' | 'moderate' | 'strict';
        /** Zero-based result-page offset supported by Brave. @default 0 @minimum 0 @maximum 9 */
        offset?: number;
        /** Ask Brave to include additional matching snippets. @default false */
        extraSnippets?: boolean;
        /** Who asked, recorded in the brave.calls spend journal (e.g. `dealInsights.leadResearch`); defaults to the calling agent or `direct`. */
        source?: string;
    },
): Promise<{ query: string; results: SearchResult[]; raw: BraveResponse }> {
    const query = String(opts.query ?? '').trim();
    if (!query) throw new Error('brave.search: query is required');

    const cache = ((ctx.state as any).brave ??= {} as { apiKey?: string });
    const apiKey = cache.apiKey
        ?? ctx.env.BRAVE_SEARCH_API_KEY
        ?? await ctx.fns.secrets.resolveSetting({ module: 'brave', key: 'apiKey' })
        ?? await ctx.fns.secrets.getLocal({ namespace: 'brave', name: 'apiKey' })
        ?? await ctx.fns.secrets.get({ ref: 'op://hyper/brave api_key.txt/credential', namespace: 'brave', name: 'apiKey' });
    if (!apiKey) throw new Error('brave.search: BRAVE_SEARCH_API_KEY is not configured');
    cache.apiKey = apiKey;

    const count = Math.max(1, Math.min(20, Math.trunc(Number(opts.count ?? 10))));
    const offset = Math.max(0, Math.min(9, Math.trunc(Number(opts.offset ?? 0))));
    const params = new URLSearchParams({
        q: query,
        count: String(count),
        offset: String(offset),
        safesearch: opts.safeSearch ?? 'moderate',
    });
    if (opts.country) params.set('country', String(opts.country).toLowerCase());
    if (opts.searchLang) params.set('search_lang', String(opts.searchLang).toLowerCase());
    if (opts.uiLang) params.set('ui_lang', String(opts.uiLang));
    if (opts.freshness) params.set('freshness', String(opts.freshness));
    if (opts.extraSnippets) params.set('extra_snippets', 'true');

    // crm: journal every HTTP request in brave.calls (spend by source; brave.usage). Kept beside upstream's braveUsage.observe.
    const agentId = String(session?.agent?.id ?? session?.agentId ?? '') || null;
    const source = String(opts.source ?? '').trim() || (agentId ? 'agent' : 'direct');
    const t0 = performance.now();
    const journal = async (row: { status: number | null; billed: boolean; code?: string | null; error?: string | null; results?: number | null; rate?: string | null }) => {
        try {
            await ctx.fns.procs.db.run({
                sql: `INSERT INTO brave.calls (query, count, "offset", http_status, billed, error_code, error, results, ms, source, agent_id, rate_remaining) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                params: [query.slice(0, 1000), count, offset, row.status, row.billed, row.code ?? null, row.error?.slice(0, 500) ?? null, row.results ?? null, Math.round(performance.now() - t0), source, agentId, row.rate ?? null],
            });
        } catch (e) {
            ctx.fns.procs.log.warn({ event: 'brave.search.journal', msg: String((e as Error)?.message ?? e).slice(0, 200) });
        }
    };
    let status: number | null = null, rate: string | null = null, errCode: string | null = null;
    let raw: BraveResponse;
    try {
    raw = await ctx.fns.braveUsage.observe({ send: async onResponse => {
        let response: Response;
        const signal = AbortSignal.timeout(15_000);
        try {
            response = await fetch(`https://api.search.brave.com/res/v1/web/search?${params}`, {
                headers: {
                    Accept: 'application/json',
                    'Accept-Encoding': 'gzip',
                    'X-Subscription-Token': apiKey,
                },
                redirect: 'error',
                signal,
            });
        } catch (error) {
            if (signal.aborted || (error instanceof Error && error.name === 'TimeoutError')) {
                throw new DOMException('brave.search: Brave API request timed out', 'TimeoutError');
            }
            throw new Error('brave.search: Brave API request failed before a response');
        }
        onResponse(response);
        status = response.status; rate = response.headers.get('x-ratelimit-remaining');
        if (!response.ok) {
            // keep Brave's error code (e.g. CREDIT_EXHAUSTED) for the journal; the body is not returned or logged
            errCode = /"code"\s*:\s*"([A-Z_]+)"/.exec((await response.text().catch(() => '')).slice(0, 2000))?.[1] ?? null;
            throw new Error(`brave.search: Brave API returned HTTP ${response.status}`);
        }
        try {
            const body = await response.json() as BraveResponse | null;
            if (!body || typeof body !== 'object' || Array.isArray(body) ||
                (body.web?.results !== undefined && (!Array.isArray(body.web.results) ||
                    body.web.results.some(item => !item || typeof item !== 'object')))) throw new Error('Invalid response');
            return body;
        } catch {
            throw new Error('brave.search: Brave API returned an unreadable or invalid JSON response');
        }
    } }) as BraveResponse;
    } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        await journal({ status, billed: status !== null && status >= 200 && status < 300, code: status === null ? 'NETWORK' : status >= 300 ? (errCode ?? `HTTP_${status}`) : 'INVALID_JSON', error: msg, rate });
        throw e;
    }
    await journal({ status, billed: true, results: raw.web?.results?.length ?? 0, rate });

    const seen = new Set<string>();
    const results: SearchResult[] = [];
    for (const item of raw.web?.results ?? []) {
        const url = String(item.url ?? '').trim();
        const title = String(item.title ?? '').trim();
        if (!url || !title || seen.has(url)) continue;
        seen.add(url);
        results.push({
            title,
            url,
            description: String(item.description ?? ''),
            age: item.age ?? null,
            pageAge: item.page_age ?? null,
            language: item.language ?? null,
            familyFriendly: typeof item.family_friendly === 'boolean' ? item.family_friendly : null,
            profile: item.profile?.long_name ?? null,
            extraSnippets: Array.isArray(item.extra_snippets) ? item.extra_snippets.map(String) : [],
        });
    }

    return { query, results, raw };
}
