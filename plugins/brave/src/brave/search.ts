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
 * @param opts.source Who asked, written to the Brave journal, e.g. `dealInsights.leadResearch`: letters, digits and `_.:-`, up to 64 characters.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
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
        /** Who asked, written to the Brave journal, e.g. `dealInsights.leadResearch`: letters, digits and `_.:-`, up to 64 characters. */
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

    // One journal row per HTTP request (braveUsage.observe): the text, everything else sent to Brave, who asked.
    const sent = Object.fromEntries([...params].filter(([key]) => key !== 'q'));
    const raw = await ctx.fns.braveUsage.observe({ query, params: sent, source: opts.source, send: async (onResponse, note) => {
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
        if (!response.ok) {
            // Brave's own code (CREDIT_EXHAUSTED, RATE_LIMITED) sits at the start of the error body: read 2000 bytes, cancel the rest.
            const reader = response.body?.getReader();
            const parts: Uint8Array[] = [];
            let size = 0;
            try {
                while (reader && size < 2000) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    parts.push(value); size += value.byteLength;
                }
            } catch { /* the status alone is enough */ } finally { await reader?.cancel().catch(() => {}); }
            note({ errorCode: /"code"\s*:\s*"([A-Z_]+)"/.exec(new TextDecoder().decode(Buffer.concat(parts).subarray(0, 2000)))?.[1] ?? null });
            throw new Error(`brave.search: Brave API returned HTTP ${response.status}`);
        }
        try {
            const body = await response.json() as BraveResponse | null;
            if (!body || typeof body !== 'object' || Array.isArray(body) ||
                (body.web?.results !== undefined && (!Array.isArray(body.web.results) ||
                    body.web.results.some(item => !item || typeof item !== 'object')))) throw new Error('Invalid response');
            note({ results: body.web?.results?.length ?? 0 });
            return body;
        } catch {
            throw new Error('brave.search: Brave API returned an unreadable or invalid JSON response');
        }
    } }) as BraveResponse;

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
