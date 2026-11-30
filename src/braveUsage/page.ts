/**
 * Show owner-only Brave Search API counts, UTC trends, internal callers and observed quota in Canvas
 *
 * Read-only dashboard of the requests recorded on this Hyper instance. No provider requests, historical imports or provisioning. Quota is a snapshot from the last HTTP response in the period, never a locally computed balance.
 * @view
 * @param opts.days Rolling number of days ending now; UTC buckets are hourly for one day and daily otherwise. @default 7 @minimum 1 @maximum 90
 * @param opts.onlyModel Return the same formatted dashboard data without HTML. The owner check still applies. @default false
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Rolling number of days ending now; UTC buckets are hourly for one day and daily otherwise. @default 7 @minimum 1 @maximum 90 */
        days?: number;
        /** Return the same formatted dashboard data without HTML. The owner check still applies. @default false */
        onlyModel?: boolean;
    },
): Promise<string | Parameters<Context['fns']['braveUsage']['pageDraw']>[0]> {
    await ctx.fns.braveUsage.ownerAccess({});
    const days = Number(opts.days ?? 7);
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new Error('Choose a period from 1 to 90 days');
    const model: Parameters<Context['fns']['braveUsage']['pageDraw']>[0] = {
        note: 'Сбор не включён. Исторических данных нет.',
        periods: [...new Set([1, 7, 30, 90, days])].sort((a, b) => a - b).map(n => ({
            href: ctx.fns.rpc.url({ fn: 'braveUsage.page', params: n === 7 ? {} : { days: n } }),
            label: n + (n === 1 ? ' день' : ' дн.'), selected: n === days,
        })),
        sections: [],
    };
    const [schema] = await ctx.fns.procs.db.select({ sql: "SELECT to_regclass('brave_usage_control') IS NOT NULL AS ready" });
    if (!schema?.ready) return opts.onlyModel === true ? model : await ctx.fns.braveUsage.pageDraw(model);
    const [control] = await ctx.fns.procs.db.select({ sql: 'SELECT enabled, first_enabled_at FROM brave_usage_control WHERE singleton' });
    if (!control) return opts.onlyModel === true ? model : await ctx.fns.braveUsage.pageDraw(model);
    const utc = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
    const to = Date.now() + 1;
    const from = to - days * 86_400_000;
    const bucketMs = days === 1 ? 3_600_000 : 86_400_000;
    model.note = (control.enabled ? 'Сбор включён' : 'Сбор на паузе') + '. Записи возможны с ' + utc(Number(control.first_enabled_at)) +
        '. Период: ' + utc(from) + ' — ' + utc(to) + '. Показаны только записанные запросы этого Hyper.';
    if (control.enabled) model.control = 'Приостановить сбор';
    const [groups, quotaRows] = await Promise.all([
        ctx.fns.procs.db.select({ sql: `WITH period AS (
            SELECT started_at / ?::bigint * ?::bigint AS bucket, agent_id, client_id, http_status, error_kind
            FROM brave_usage_requests WHERE started_at >= ? AND started_at < ?
        ) SELECT bucket, agent_id, client_id, http_status,
            GROUPING(bucket, agent_id, client_id, http_status) AS group_mask,
            count(*) AS total, count(error_kind) AS errors,
            count(*) FILTER (WHERE http_status = 429) AS limited,
            count(*) FILTER (WHERE http_status IS NULL) AS no_status
        FROM period GROUP BY GROUPING SETS ((), (bucket), (agent_id), (client_id), (http_status))
        ORDER BY group_mask, bucket, total DESC, agent_id, client_id, http_status`, params: [bucketMs, bucketMs, from, to] }),
        ctx.fns.procs.db.select({ sql: `SELECT responded_at, quota FROM brave_usage_requests
            WHERE started_at >= ? AND started_at < ? AND responded_at IS NOT NULL
            ORDER BY responded_at DESC, id DESC LIMIT 1`, params: [from, to] }),
    ]);
    const total = groups.find(g => Number(g.group_mask) === 15);
    const counts = (g: NonNullable<typeof total>) => [String(g.total), String(g.errors), String(g.limited), String(g.no_status)];
    const headings = ['Запросы', 'Ошибки', 'HTTP 429', 'Без HTTP-статуса'];
    model.sections.push({ title: 'Итого', headings, rows: total && Number(total.total) > 0 ? [counts(total)] : [],
        note: Number(total?.total) ? undefined : 'За этот период пока нет записей.' });
    const group = (mask: number) => groups.filter(g => Number(g.group_mask) === mask);
    if (Number(total?.total) > 0) model.sections.push(
        { title: 'Динамика (интервалы с записями)', headings: ['Начало (UTC)', ...headings],
            rows: group(7).map(g => [utc(Number(g.bucket)), ...counts(g)]) },
        { title: 'По агентам', headings: ['Агент', ...headings], rows: group(11).map(g => [String(g.agent_id ?? 'Неизвестен'), ...counts(g)]) },
        { title: 'По клиентам', headings: ['Внутренний ID', ...headings], rows: group(13).map(g => [String(g.client_id ?? 'Неизвестен'), ...counts(g)]) },
        { title: 'По HTTP-статусу', headings: ['Статус', 'Запросы'], rows: group(14).map(g => [String(g.http_status ?? 'Не получен'), String(g.total)]) },
    );
    const last = quotaRows[0];
    const observed = Number(last?.responded_at);
    const quotas: Awaited<ReturnType<Context['fns']['braveUsage']['quota']>> = Array.isArray(last?.quota) ? last.quota : [];
    model.sections.push({ title: 'Квота Brave', note: quotas.length ? 'Снимок из ответа Brave на ' + utc(observed) + '. Это не текущий остаток.' :
        'Подтверждённых данных о квоте в последнем HTTP-ответе за период нет.',
        headings: ['Окно', 'Лимит', 'Остаток на момент ответа', 'Сброс по данным ответа'],
        rows: quotas.map(q => [q.windowSeconds === null ? 'Неизвестно' : q.windowSeconds + ' с',
            q.limit === 0 ? 'Без лимита' : String(q.limit ?? 'Неизвестно'),
            q.limit === 0 ? 'Не применимо' : String(q.remaining ?? 'Неизвестно'),
            q.resetSeconds === null ? 'Неизвестно' : utc(observed + q.resetSeconds * 1000)]),
    });
    return opts.onlyModel === true ? model : await ctx.fns.braveUsage.pageDraw(model);
}
