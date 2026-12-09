/**
 * Count Brave Search requests and estimate spend for a period, split by day, source or agent
 *
 * Read-only summary of the one Brave journal (`brave_usage_requests`), for agents and people alike: requests, billed (Brave answered HTTP 2xx), failed (the caller got an error, including a 2xx with an unreadable body), estimated cost at `braveUsage.costPerRequestUsd`, average duration, and the last failure inside the same period. Makes no request to Brave. For the requests themselves, with their text, open `braveUsage.page`.
 * @param opts.days Whole number of days counted back from now. @default 30 @minimum 1 @maximum 366
 * @param opts.groupBy How to split the rows: by UTC day, by source (who asked; `agent` or `direct` when the caller named none) or by agent id. @default day
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Whole number of days counted back from now. @default 30 @minimum 1 @maximum 366 */
        days?: number;
        /** How to split the rows: by UTC day, by source (who asked; `agent` or `direct` when the caller named none) or by agent id. @default day */
        groupBy?: 'day' | 'source' | 'agent';
    },
): Promise<{
    days: number;
    costPerRequestUsd: number;
    total: { requests: number; billed: number; failed: number; costUsd: number };
    rows: Array<{ key: string; requests: number; billed: number; failed: number; avgMs: number; costUsd: number }>;
    lastError: { at: string; status: number | null; kind: string; code: string | null } | null;
}> {
    const days = opts.days ?? 30;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 366) {
        throw new Error('braveUsage.totals: days must be a whole number from 1 to 366');
    }
    const groupBy = opts.groupBy ?? 'day';
    if (groupBy !== 'day' && groupBy !== 'source' && groupBy !== 'agent') {
        throw new Error('braveUsage.totals: groupBy must be day, source or agent');
    }
    const key = groupBy === 'source' ? `coalesce(source, CASE WHEN agent_id IS NOT NULL THEN 'agent' ELSE 'direct' END)`
        : groupBy === 'agent' ? `coalesce(agent_id, '—')`
        : `to_char(to_timestamp(started_at / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;
    const price = (await ctx.fns.settings.getNumber({ module: 'braveUsage', scopeType: 'global', key: 'costPerRequestUsd', fallback: 0.005 })) ?? 0.005;
    const from = Date.now() - days * 86_400_000;
    const [groups, errors] = await Promise.all([
        ctx.fns.procs.db.select({
            sql: `SELECT ${key} AS key, count(*)::int AS requests,
                    count(*) FILTER (WHERE http_status BETWEEN 200 AND 299)::int AS billed,
                    count(error_kind)::int AS failed,
                    round(avg(finished_at - started_at))::int AS avg_ms
                FROM brave_usage_requests WHERE started_at >= ? GROUP BY 1 ORDER BY ${groupBy === 'day' ? '1' : '2 DESC, 1'}`,
            params: [from],
        }),
        ctx.fns.procs.db.select({
            sql: `SELECT started_at, http_status, error_kind, error_code FROM brave_usage_requests
                WHERE error_kind IS NOT NULL AND started_at >= ? ORDER BY started_at DESC LIMIT 1`,
            params: [from],
        }),
    ]);
    // Four decimals: one request costs half a cent, so rounding each row to a cent would not add up.
    const cost = (billed: number) => Math.round(billed * price * 1e4) / 1e4;
    const rows = groups.map(g => ({
        key: String(g.key), requests: Number(g.requests), billed: Number(g.billed), failed: Number(g.failed),
        avgMs: Number(g.avg_ms), costUsd: cost(Number(g.billed)),
    }));
    const sum = (field: 'requests' | 'billed' | 'failed') => rows.reduce((total, row) => total + row[field], 0);
    const last = errors[0];
    return {
        days,
        costPerRequestUsd: price,
        total: { requests: sum('requests'), billed: sum('billed'), failed: sum('failed'), costUsd: cost(sum('billed')) },
        rows,
        lastError: last ? {
            at: new Date(Number(last.started_at)).toISOString(), status: last.http_status ?? null,
            kind: String(last.error_kind), code: last.error_code ?? null,
        } : null,
    };
}
