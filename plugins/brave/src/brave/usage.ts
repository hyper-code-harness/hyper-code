type UsageRow = {
    /** Group key: day `YYYY-MM-DD`, source name or agent id, depending on `groupBy`. */
    key: string;
    /** HTTP requests sent to Brave. */
    requests: number;
    /** Successful requests Brave charges for. */
    billed: number;
    /** Requests Brave refused or that failed on the network. */
    failed: number;
    /** Estimated cost of the billed requests in USD (billed × brave.costPerRequestUsd). */
    costUsd: number;
};

/**
 * Reports Brave Search API usage and estimated spend from our own journal `brave.calls`, which brave.search writes for every request.
 *
 * Use it to answer "how much do we spend on Brave, who spends it, is it failing": totals for the period, rows grouped by day, source or agent,
 * the last error (for example 402 CREDIT_EXHAUSTED when the prepaid balance ran out). Cost is an estimate: billed requests × the
 * `brave.costPerRequestUsd` setting; the real invoice is in the Brave dashboard. Read-only, two SQL queries.
 *
 * @param opts.days Period in days, counted back from now. @default 30 @minimum 1 @maximum 366
 * @param opts.groupBy How to split the rows: by day, by source (who asked: `dealInsights.leadResearch`, `agent`, `direct`) or by agent id. @default day
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Period in days, counted back from now. @default 30 @minimum 1 @maximum 366 */
    days?: number;
    /** How to split the rows: by day, by source (who asked) or by agent id. @default day */
    groupBy?: 'day' | 'source' | 'agent';
}): Promise<{
    days: number;
    costPerRequestUsd: number;
    total: { requests: number; billed: number; failed: number; costUsd: number };
    rows: UsageRow[];
    lastError: { at: string; status: number | null; code: string | null; error: string | null } | null;
}> {
    const days = Math.min(366, Math.max(1, Math.floor(Number(opts.days ?? 30))));
    const groupBy = opts.groupBy ?? 'day';
    const keyExpr = groupBy === 'source' ? `coalesce(source, 'direct')` : groupBy === 'agent' ? `coalesce(agent_id, '—')` : `to_char(at, 'YYYY-MM-DD')`;
    const price = (await ctx.fns.settings.getNumber({ module: 'brave', scopeType: 'global', key: 'costPerRequestUsd', fallback: 0.005 })) ?? 0.005;
    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT ${keyExpr} AS key, count(*)::int AS requests, count(*) FILTER (WHERE billed)::int AS billed, count(*) FILTER (WHERE NOT billed)::int AS failed
              FROM brave.calls WHERE at > now() - make_interval(days => ?) GROUP BY 1 ORDER BY ${groupBy === 'day' ? '1' : '2 DESC'}`,
        params: [days],
    }) as Array<{ key: string; requests: number; billed: number; failed: number }>;
    const [err] = await ctx.fns.procs.db.select({
        sql: `SELECT at, http_status AS status, error_code AS code, error FROM brave.calls WHERE NOT billed ORDER BY at DESC LIMIT 1`,
        params: [],
    }) as Array<{ at: Date | string; status: number | null; code: string | null; error: string | null }>;
    const cost = (n: number) => Math.round(n * price * 100) / 100;
    const out = rows.map(r => ({ key: String(r.key), requests: Number(r.requests), billed: Number(r.billed), failed: Number(r.failed), costUsd: cost(Number(r.billed)) }));
    const sum = (k: 'requests' | 'billed' | 'failed') => out.reduce((a, r) => a + r[k], 0);
    return {
        days,
        costPerRequestUsd: price,
        total: { requests: sum('requests'), billed: sum('billed'), failed: sum('failed'), costUsd: cost(sum('billed')) },
        rows: out,
        lastError: err ? { at: new Date(err.at).toISOString(), status: err.status, code: err.code, error: err.error } : null,
    };
}
