/**
 * Journal one Brave Search request: text, parameters, caller, timing, outcome and quota
 *
 * Internal transport wrapper called once per outbound request, never at the generic search layer. Always on — there is no pause. Preserves the callback result or error. Writes the search text and the other request parameters, who asked, start / first byte / finish times, HTTP status, a fixed outcome kind, Brave's own error code, the result count and validated quota numbers. Never writes the subscription token, response bodies or raw headers.
 * @param opts.send In-process callback that performs exactly one Brave request, notifies the observer before reading its response body and reports the result count or Brave's error code through its second argument.
 * @param opts.query Search text exactly as sent to Brave; the first 2000 characters are stored.
 * @param opts.params The other query-string parameters sent to Brave, such as `count`, `offset` or `country`; up to 16 short string values are stored.
 * @param opts.source Who asked, e.g. `dealInsights.leadResearch`; stored only when it is 1–64 letters, digits or `_.:-`.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** In-process callback that performs exactly one Brave request, notifies the observer before reading its response body and reports the result count or Brave's error code through its second argument. */
        send: (
            onResponse: (response: Response) => void,
            note: (detail: { results?: number; errorCode?: string | null }) => void,
        ) => Promise<unknown>;
        /** Search text exactly as sent to Brave; the first 2000 characters are stored. */
        query?: string;
        /** The other query-string parameters sent to Brave, such as `count`, `offset` or `country`; up to 16 short string values are stored. */
        params?: Record<string, string>;
        /** Who asked, e.g. `dealInsights.leadResearch`; stored only when it is 1–64 letters, digits or `_.:-`. */
        source?: string;
    },
): Promise<unknown> {
    if (typeof opts.send !== 'function') throw new Error('Brave observation requires an in-process transport callback');
    let agentId: string | null = null;
    let clientId: string | null = null;
    try {
        const id = session?.agent?.id ?? session?.agentId;
        if (typeof id === 'string' && /^[a-z]{1,16}$/.test(id)) agentId = id;
        else if (session?.req) {
            const who = await ctx.fns.auth.currentUser({ req: session.req });
            const id = who.user?.id;
            if (typeof id === 'string' && /^[a-z0-9-]{1,64}$/.test(id) && who.user?.disabledAt == null) clientId = id;
        }
    } catch {
        ctx.fns.procs.log.warn({ event: 'braveUsage.identity.unavailable' });
    }
    const query = typeof opts.query === 'string' ? opts.query.slice(0, 2000) : null;
    const source = typeof opts.source === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(opts.source) ? opts.source : null;
    const sent = Object.entries(opts.params && typeof opts.params === 'object' ? opts.params : {})
        .filter(([key, value]) => /^[a-z_]{1,32}$/.test(key) && typeof value === 'string' && value.length <= 200).slice(0, 16);
    const id = crypto.randomUUID();
    const started = Date.now();
    const observation: {
        responded: number | null;
        status: number | null;
        errorKind: 'http' | 'transport' | 'timeout' | 'response' | null;
        quota: ReturnType<Context['fns']['braveUsage']['quota']> | null;
        results: number | null;
        errorCode: string | null;
    } = { responded: null, status: null, errorKind: null, quota: null, results: null, errorCode: null };
    try {
        return await opts.send(response => {
            if (observation.responded !== null) return;
            observation.responded = Date.now();
            observation.status = response.status >= 100 && response.status <= 599 ? response.status : null;
            if (!response.ok) observation.errorKind = 'http';
            observation.quota = ctx.fns.braveUsage.quota({ headers: response.headers });
        }, detail => {
            const results = detail?.results;
            if (typeof results === 'number' && Number.isInteger(results) && results >= 0 && results <= 1000) observation.results = results;
            const code = detail?.errorCode;
            if (typeof code === 'string' && /^[A-Z_]{1,64}$/.test(code)) observation.errorCode = code;
        });
    } catch (error) {
        observation.errorKind ??= observation.responded !== null ? 'response' :
            error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'transport';
        throw error;
    } finally {
        const finished = Date.now();
        try {
            const snapshot = await observation.quota;
            const base = [id, started, finished, observation.responded, agentId, clientId, observation.status,
                observation.errorKind, snapshot?.length ? JSON.stringify(snapshot) : null];
            try {
                await ctx.fns.procs.db.run({
                    sql: `INSERT INTO brave_usage_requests
                        (id, started_at, finished_at, responded_at, agent_id, client_id, http_status, error_kind, quota,
                         query, params, source, results, error_code)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?::jsonb, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
                    params: [...base, query, sent.length ? JSON.stringify(Object.fromEntries(sent)) : null, source,
                        observation.results, observation.errorCode],
                });
            } catch {
                // Code saved before the journal migration ran: keep counting with the columns that exist.
                await ctx.fns.procs.db.run({
                    sql: `INSERT INTO brave_usage_requests
                        (id, started_at, finished_at, responded_at, agent_id, client_id, http_status, error_kind, quota)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb) ON CONFLICT (id) DO NOTHING`,
                    params: base,
                });
                ctx.fns.procs.log.warn({ event: 'braveUsage.write.legacy' });
            }
        } catch {
            ctx.fns.procs.log.warn({ event: 'braveUsage.write.failed' });
        }
    }
}
