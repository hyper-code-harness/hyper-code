/**
 * Count a Brave Search outbound request and attach sanitized response metadata
 *
 * Internal transport wrapper called once per outbound request, never at the generic search layer. Preserves the callback result or error. Writes only times, server-derived internal IDs, HTTP status, fixed outcome codes and validated quota numbers.
 * @param opts.send In-process callback that performs exactly one Brave request and notifies the observer before reading its response body.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** In-process callback that performs exactly one Brave request and notifies the observer before reading its response body. */
        send: (onResponse: (response: Response) => void) => Promise<unknown>;
    },
): Promise<unknown> {
    if (typeof opts.send !== 'function') throw new Error('Brave observation requires an in-process transport callback');
    let enabled = false;
    try {
        const [schema] = await ctx.fns.procs.db.select({ sql: "SELECT to_regclass('brave_usage_control') IS NOT NULL AS ready" });
        if (schema?.ready) {
            const [control] = await ctx.fns.procs.db.select({ sql: 'SELECT enabled FROM brave_usage_control WHERE singleton' });
            enabled = control?.enabled === true;
        }
    } catch {
        ctx.fns.procs.log.warn({ event: 'braveUsage.control.unavailable' });
    }
    if (!enabled) return await opts.send(() => {});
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
    const id = crypto.randomUUID();
    const started = Date.now();
    const observation: {
        responded: number | null;
        status: number | null;
        errorKind: 'http' | 'transport' | 'timeout' | 'response' | null;
        quota: ReturnType<Context['fns']['braveUsage']['quota']> | null;
    } = { responded: null, status: null, errorKind: null, quota: null };
    try {
        return await opts.send(response => {
            if (observation.responded !== null) return;
            observation.responded = Date.now();
            observation.status = response.status >= 100 && response.status <= 599 ? response.status : null;
            if (!response.ok) observation.errorKind = 'http';
            observation.quota = ctx.fns.braveUsage.quota({ headers: response.headers });
        });
    } catch (error) {
        observation.errorKind ??= observation.responded !== null ? 'response' :
            error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'transport';
        throw error;
    } finally {
        const finished = Date.now();
        try {
            const snapshot = await observation.quota;
            await ctx.fns.procs.db.run({
                sql: `INSERT INTO brave_usage_requests
                    (id, started_at, finished_at, responded_at, agent_id, client_id, http_status, error_kind, quota)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb) ON CONFLICT (id) DO NOTHING`,
                params: [id, started, finished, observation.responded, agentId, clientId, observation.status,
                    observation.errorKind, snapshot?.length ? JSON.stringify(snapshot) : null],
            });
        } catch {
            ctx.fns.procs.log.warn({ event: 'braveUsage.write.failed' });
        }
    }
}
