/**
 * Show Brave Search API requests in Canvas: counts, spend, UTC trend, callers, the latest requests with their text, and observed quota
 *
 * Read-only dashboard of the one Brave journal on this Hyper instance, open to everyone who can open the page. No provider requests and no historical imports. Spend is billed requests (HTTP 2xx) times `braveUsage.costPerRequestUsd`, an estimate. Quota is a snapshot from the last HTTP response in the period, never a locally computed balance.
 * @view
 * @param opts.days Rolling number of days ending now; UTC buckets are hourly for one day and daily otherwise. @default 7 @minimum 1 @maximum 90
 * @param opts.onlyModel Return the same formatted dashboard data without HTML. @default false
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Rolling number of days ending now; UTC buckets are hourly for one day and daily otherwise. @default 7 @minimum 1 @maximum 90 */
        days?: number;
        /** Return the same formatted dashboard data without HTML. @default false */
        onlyModel?: boolean;
    },
): Promise<string | Parameters<Context['fns']['braveUsage']['pageDraw']>[0]> {
    const days = opts.days ?? 7;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 90) throw new Error('Choose a period from 1 to 90 days');
    const utc = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
    const to = Date.now() + 1;
    const from = to - days * 86_400_000;
    const bucketMs = days === 1 ? 3_600_000 : 86_400_000;
    const price = (await ctx.fns.settings.getNumber({ module: 'braveUsage', scopeType: 'global', key: 'costPerRequestUsd', fallback: 0.005 })) ?? 0.005;
    const usd = (billed: number) => '$' + (Math.round(billed * price * 1e4) / 1e4).toFixed(4).replace(/0{1,2}$/, '');
    const model: Parameters<Context['fns']['braveUsage']['pageDraw']>[0] = {
        note: 'Пишется каждый запрос к Brave. Период: ' + utc(from) + ' — ' + utc(to) + '. Цена запроса: $' + price + ' (оценка).',
        periods: [...new Set([1, 7, 30, 90, days])].sort((a, b) => a - b).map(n => ({
            href: ctx.fns.rpc.url({ fn: 'braveUsage.page', params: n === 7 ? {} : { days: n } }),
            label: n + (n === 1 ? ' день' : ' дн.'), selected: n === days,
        })),
        sections: [],
    };
    const [groups, quotaRows, recent] = await Promise.all([
        ctx.fns.procs.db.select({ sql: `WITH period AS (
            SELECT started_at / ?::bigint * ?::bigint AS bucket, agent_id, client_id, http_status, error_kind,
                coalesce(source, CASE WHEN agent_id IS NOT NULL THEN 'agent' ELSE 'direct' END) AS source,
                finished_at - started_at AS ms
            FROM brave_usage_requests WHERE started_at >= ? AND started_at < ?
        ) SELECT bucket, agent_id, client_id, http_status, source,
            GROUPING(bucket, agent_id, client_id, http_status, source) AS group_mask,
            count(*) AS total, count(error_kind) AS errors,
            count(*) FILTER (WHERE http_status BETWEEN 200 AND 299) AS billed,
            count(*) FILTER (WHERE http_status = 429) AS limited,
            count(*) FILTER (WHERE http_status IS NULL) AS no_status,
            round(avg(ms)) AS avg_ms
        FROM period GROUP BY GROUPING SETS ((), (bucket), (agent_id), (client_id), (http_status), (source))
        ORDER BY group_mask, bucket, total DESC, agent_id, client_id, http_status, source`, params: [bucketMs, bucketMs, from, to] }),
        ctx.fns.procs.db.select({ sql: `SELECT responded_at, quota FROM brave_usage_requests
            WHERE started_at >= ? AND started_at < ? AND responded_at IS NOT NULL
            ORDER BY responded_at DESC, id DESC LIMIT 1`, params: [from, to] }),
        ctx.fns.procs.db.select({ sql: `SELECT started_at, finished_at - started_at AS ms, source, agent_id, client_id,
                http_status, error_kind, error_code, results, query, params
            FROM brave_usage_requests WHERE started_at >= ? AND started_at < ?
            ORDER BY started_at DESC, id DESC LIMIT 100`, params: [from, to] }),
    ]);
    const total = groups.find(g => Number(g.group_mask) === 31);
    const counts = (g: NonNullable<typeof total>) => [String(g.total), String(g.billed), usd(Number(g.billed)), String(g.errors),
        String(g.limited), String(g.no_status), String(g.avg_ms ?? '—')];
    const headings = ['Запросы', 'Оплачено', 'Стоимость', 'Ошибки', 'HTTP 429', 'Без HTTP-статуса', 'Среднее, мс'];
    model.sections.push({ title: 'Итого', headings, rows: total && Number(total.total) > 0 ? [counts(total)] : [],
        note: Number(total?.total) ? undefined : 'За этот период пока нет записей.' });
    const group = (mask: number) => groups.filter(g => Number(g.group_mask) === mask);
    if (Number(total?.total) > 0) model.sections.push(
        { title: 'Динамика (интервалы с записями)', headings: ['Начало (UTC)', ...headings],
            rows: group(15).map(g => [utc(Number(g.bucket)), ...counts(g)]) },
        { title: 'По источникам', headings: ['Источник', ...headings], rows: group(30).map(g => [String(g.source), ...counts(g)]) },
        { title: 'По агентам', headings: ['Агент', ...headings], rows: group(23).map(g => [String(g.agent_id ?? 'Неизвестен'), ...counts(g)]) },
        { title: 'По клиентам', headings: ['Внутренний ID', ...headings], rows: group(27).map(g => [String(g.client_id ?? 'Неизвестен'), ...counts(g)]) },
        { title: 'По HTTP-статусу', headings: ['Статус', 'Запросы'], rows: group(29).map(g => [String(g.http_status ?? 'Не получен'), String(g.total)]) },
        { title: 'Последние запросы', note: recent.length === 100 ? 'Показаны последние 100.' : undefined,
            headings: ['Время (UTC)', 'мс', 'Источник', 'Агент', 'Статус', 'Ошибка', 'Результаты', 'Параметры', 'Запрос'],
            rows: recent.map(r => [utc(Number(r.started_at)), String(r.ms), String(r.source ?? (r.agent_id ? 'agent' : 'direct')),
                String(r.agent_id ?? r.client_id ?? '—'), String(r.http_status ?? '—'), String(r.error_code ?? r.error_kind ?? ''),
                String(r.results ?? ''),
                r.params && typeof r.params === 'object' ? Object.entries(r.params).map(([k, v]) => k + '=' + v).join(' ') : '',
                String(r.query ?? '')]) },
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
            q.resetSeconds === null || q.resetSeconds === undefined ? 'Неизвестно' : utc(observed + q.resetSeconds * 1000)]),
    });
    return opts.onlyModel === true ? model : await ctx.fns.braveUsage.pageDraw(model);
}
