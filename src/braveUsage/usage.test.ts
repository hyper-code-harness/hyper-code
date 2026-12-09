// The Brave journal on the real test Postgres: nothing of ours is replaced. Only the network call to Brave is
// answered locally (globalThis.fetch), because the suite never touches the real network.
import { afterEach, expect, test } from 'bun:test';
import { mkTestCtx } from '../_testCtx.entry';
import braveSearch from '../../plugins/brave/src/brave/search';
import webSearch from '../../plugins/websearch/src/websearch/search';
import journalMigration from './$migration_20331210120000_brave_journal';

const privateKey = 'private-key-marker';
const privateBody = 'private-body-marker';
const privateHeader = 'private-header-marker';
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

async function fixture() {
    const ctx = await mkTestCtx({ env: { BRAVE_SEARCH_API_KEY: privateKey } });
    ctx.state.registry.brave = { search: braveSearch };
    ctx.state.registry.websearch = { search: webSearch };
    const fromAgent = Object.create(ctx);
    fromAgent.session = { agentId: 'testagent', kind: 'agent' };
    const rows = (sql: string, params: unknown[] = []) => ctx.fns.procs.db.select({ sql, params });
    return { ctx, fromAgent, rows };
}
const found = (n = 2) => Response.json({ web: { results: Array.from({ length: n }, (_, i) => ({ title: 'T' + i, url: 'https://example.test/' + i })) } }, { headers: {
    'X-RateLimit-Policy': '1;w=1, 15000;w=2592000', 'X-RateLimit-Limit': '1, 15000',
    'X-RateLimit-Remaining': '0, 14523', 'X-RateLimit-Reset': '1, 1234567', 'Set-Cookie': privateHeader,
} });
const journal = `SELECT query, params, source, agent_id, http_status, error_kind, error_code, results,
    (finished_at - started_at)::int AS ms, (responded_at - started_at)::int AS first_byte_ms, quota
    FROM brave_usage_requests ORDER BY started_at, finished_at`;

test('every request is one journal row: text, parameters, who asked, timing, outcome — and no secrets', async () => {
    const { ctx, fromAgent, rows } = await fixture();
    let sends = 0;
    let pulled = 0;
    let next: () => Response | Promise<Response> = async () => { await Bun.sleep(40); return found(2); };
    globalThis.fetch = (async (url: string, init: RequestInit) => {
        if (!url.startsWith('https://api.search.brave.com/res/v1/web/search?')) throw new Error('Unexpected destination');
        expect(new Headers(init.headers).get('x-subscription-token')).toBe(privateKey);
        sends++;
        return next();
    }) as typeof fetch;

    await expect(fromAgent.fns.brave.search({ query: ' ' })).rejects.toThrow('query is required');
    // 1. through the generic search layer, from an agent, with a named source
    await fromAgent.fns.websearch.search({ query: 'Jane Doe Acme Health CTO', engine: 'brave', limit: 5, source: 'dealInsights.leadResearch' });
    // 2. Brave refuses: its own code is at the start of a 256 MB body, of which only the start is read
    next = () => new Response(new ReadableStream({ pull(c) {
        pulled++;
        c.enqueue(new TextEncoder().encode(pulled === 1 ? `{"error":{"code":"CREDIT_EXHAUSTED","detail":"${privateBody}"}}`.padEnd(65536) : ' '.repeat(65536)));
        if (pulled >= 4096) c.close();
    } }), { status: 402, headers: { 'x-ratelimit-remaining': `0, ${privateHeader}` } });
    await expect(ctx.fns.brave.search({ query: 'second', country: 'PT', offset: 2, source: 'bad source; DROP TABLE x' })).rejects.toThrow(/^brave.search: Brave API returned HTTP 402$/);
    // 3. the network fails, 4. the request times out
    next = () => { throw new Error(privateKey); };
    await expect(ctx.fns.brave.search({ query: 'third' })).rejects.toThrow(/^brave.search: Brave API request failed before a response$/);
    next = () => { throw new DOMException('slow', 'TimeoutError'); };
    await expect(ctx.fns.brave.search({ query: 'fourth' })).rejects.toThrow(/^brave.search: Brave API request timed out$/);
    // 5. HTTP 200 whose body is not the JSON we asked for (a gateway page): the caller gets an error, so it is one
    next = () => new Response('<html>gateway ' + privateBody + '</html>');
    await expect(ctx.fns.brave.search({ query: 'fifth' })).rejects.toThrow(/invalid JSON response$/);
    // 6. an owner's pause from the older version no longer stops the journal
    await ctx.fns.procs.db.run({ sql: `INSERT INTO brave_usage_control (singleton, enabled, first_enabled_at) VALUES (TRUE, FALSE, 1)
        ON CONFLICT (singleton) DO UPDATE SET enabled = FALSE` });
    next = () => found(0);
    await ctx.fns.brave.search({ query: 'x'.repeat(3000) });

    expect(sends).toBe(6);
    expect(pulled).toBeLessThan(8);
    const all = await rows(journal);
    expect(all.map((r: any) => [r.query.slice(0, 24), r.source, r.agent_id, r.http_status, r.error_kind, r.error_code, r.results])).toEqual([
        ['Jane Doe Acme Health CTO', 'dealInsights.leadResearch', 'testagent', 200, null, null, 2],
        ['second', null, null, 402, 'http', 'CREDIT_EXHAUSTED', null],
        ['third', null, null, null, 'transport', null, null],
        ['fourth', null, null, null, 'timeout', null, null],
        ['fifth', null, null, 200, 'response', null, null],
        ['x'.repeat(24), null, null, 200, null, null, 0],
    ]);
    expect(all[0].params).toEqual({ count: '5', offset: '0', safesearch: 'moderate' });
    expect(all[1].params).toEqual({ count: '10', offset: '2', safesearch: 'moderate', country: 'pt' });
    expect(all[5].query).toHaveLength(2000);
    expect(all[0].ms).toBeGreaterThanOrEqual(35);
    expect(all[0].first_byte_ms).toBeGreaterThanOrEqual(35);
    expect(all[2].first_byte_ms).toBeNull();
    expect(all[0].quota[1]).toEqual({ limit: 15000, windowSeconds: 2592000, remaining: 14523, resetSeconds: 1234567 });
    const everything = JSON.stringify(await rows('SELECT * FROM brave_usage_requests'));
    for (const secret of [privateKey, privateBody, privateHeader, 'DROP TABLE', 'api.search.brave.com']) expect(everything).not.toContain(secret);
});

test('totals: counts, spend and the last failure of the same period; days must be a whole number', async () => {
    const { ctx, fromAgent, rows } = await fixture();
    let next: () => Response = () => found(1);
    globalThis.fetch = (async () => next()) as unknown as typeof fetch;
    await fromAgent.fns.brave.search({ query: 'a', source: 'dealInsights.leadResearch' });
    await fromAgent.fns.brave.search({ query: 'b' });
    await ctx.fns.brave.search({ query: 'c' });
    next = () => new Response('<html>gateway</html>');
    await expect(ctx.fns.brave.search({ query: 'broken' })).rejects.toThrow('invalid JSON');
    // a refusal long before the period must not show up as "the last error" of this week
    const old = Date.now() - 100 * 86_400_000;
    await ctx.fns.procs.db.run({ sql: `INSERT INTO brave_usage_requests (id, started_at, finished_at, http_status, error_kind, error_code, query)
        VALUES (gen_random_uuid(), ?, ?, 402, 'http', 'CREDIT_EXHAUSTED', 'old')`, params: [old, old + 5] });

    const week = await ctx.fns.braveUsage.totals({ days: 7 });
    expect(week.total).toEqual({ requests: 4, billed: 4, failed: 1, costUsd: 0.02 });
    expect(week.rows).toHaveLength(1);
    expect(week.lastError).toMatchObject({ status: 200, kind: 'response', code: null });
    const bySource = await ctx.fns.braveUsage.totals({ days: 7, groupBy: 'source' });
    expect(bySource.rows.map((r: any) => [r.key, r.requests, r.billed, r.failed, r.costUsd])).toEqual([
        ['direct', 2, 2, 1, 0.01], ['agent', 1, 1, 0, 0.005], ['dealInsights.leadResearch', 1, 1, 0, 0.005],
    ]);
    const byAgent = await ctx.fns.braveUsage.totals({ days: 7, groupBy: 'agent' });
    expect(byAgent.rows.map((r: any) => [r.key, r.requests]).sort()).toEqual([['testagent', 2], ['—', 2]]);
    const year = await ctx.fns.braveUsage.totals({ days: 366 });
    expect(year.total).toEqual({ requests: 5, billed: 4, failed: 2, costUsd: 0.02 });
    await ctx.fns.procs.db.run({ sql: `DELETE FROM brave_usage_requests WHERE error_kind = 'response'` });
    expect((await ctx.fns.braveUsage.totals({ days: 7 })).lastError).toBeNull();
    expect((await ctx.fns.braveUsage.totals({ days: 366 })).lastError).toMatchObject({ status: 402, kind: 'http', code: 'CREDIT_EXHAUSTED' });
    expect((await ctx.fns.braveUsage.totals({})).days).toBe(30);
    for (const days of ['abc', '7', NaN, 0, 1.5, 367, Infinity] as any[]) {
        await expect(ctx.fns.braveUsage.totals({ days })).rejects.toThrow('days must be a whole number from 1 to 366');
    }
    await expect(ctx.fns.braveUsage.totals({ groupBy: `x'; DROP TABLE brave_usage_requests; --` as any })).rejects.toThrow('groupBy must be');
    expect(JSON.stringify(year)).not.toContain('broken');
    // the failure lookup has its own small index, so it does not walk every request of the period
    expect((await rows(`SELECT indexdef FROM pg_indexes WHERE indexname = 'brave_usage_errors'`))[0].indexdef).toContain('WHERE (error_kind IS NOT NULL)');
});

test('the page shows the requests with their text to whoever opens it', async () => {
    const { ctx, fromAgent } = await fixture();
    globalThis.fetch = (async () => found(3)) as unknown as typeof fetch;
    await fromAgent.fns.brave.search({ query: 'aidbox <b>pricing</b>', source: 'dealInsights.leadResearch', country: 'US' });
    const model: any = await ctx.fns.braveUsage.page({ onlyModel: true, days: 1 });
    expect(model.note).toContain('Пишется каждый запрос');
    expect(model.sections[0].rows[0].slice(0, 4)).toEqual(['1', '1', '$0.005', '0']);
    expect(model.sections.find((s: any) => s.title === 'По источникам').rows[0][0]).toBe('dealInsights.leadResearch');
    const recent = model.sections.find((s: any) => s.title === 'Последние запросы').rows[0];
    expect(recent.slice(2)).toEqual(['dealInsights.leadResearch', 'testagent', '200', '', '3', 'count=10 offset=0 country=us safesearch=moderate', 'aidbox <b>pricing</b>']);
    const page = await ctx.fns.procs.http.dispatch({ method: 'GET', url: '/rpc/braveUsage.page', headers: { 'hx-request': 'true' } });
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('aidbox &lt;b&gt;pricing&lt;/b&gt;');
    expect(html).not.toContain('Приостановить');
    await expect(ctx.fns.braveUsage.page({ days: 'abc' as any })).rejects.toThrow('1 to 90 days');
});

test('the migration moves brave.calls into the one journal before dropping it, without doubling requests', async () => {
    const { ctx, rows } = await fixture();
    // the second journal exactly as plugins/brave created it on the crm server
    await ctx.fns.procs.db.exec({ sql: `CREATE SCHEMA IF NOT EXISTS brave;
        CREATE TABLE brave.calls(
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), query text NOT NULL,
          count integer, "offset" integer, http_status integer, billed boolean NOT NULL DEFAULT false, error_code text,
          error text, results integer, ms integer, source text, agent_id text, rate_remaining text);
        CREATE INDEX brave_calls_at_idx ON brave.calls(at);
        CREATE INDEX brave_calls_source_idx ON brave.calls(source, at);` });
    const t = Date.UTC(2026, 10, 20, 12, 0, 0);
    const at = (ms: number) => new Date(ms).toISOString();
    // a request both journals saw: the old one has timing and quota, brave.calls has the text
    await ctx.fns.procs.db.run({ sql: `INSERT INTO brave_usage_requests (id, started_at, finished_at, responded_at, agent_id, http_status, quota)
        VALUES (gen_random_uuid(), ?, ?, ?, 'ab', 200, '[{"limit":15000,"remaining":14000,"windowSeconds":2592000,"resetSeconds":5}]'::jsonb)`, params: [t, t + 400, t + 350] });
    // a request only the old journal saw stays as it is
    await ctx.fns.procs.db.run({ sql: `INSERT INTO brave_usage_requests (id, started_at, finished_at, responded_at, agent_id, http_status)
        VALUES (gen_random_uuid(), ?, ?, ?, 'ab', 200)`, params: [t + 3_600_000, t + 3_600_300, t + 3_600_200] });
    await ctx.fns.procs.db.run({ sql: `INSERT INTO brave.calls (at, query, count, "offset", http_status, billed, error_code, error, results, ms, source, agent_id, rate_remaining) VALUES
        (?::timestamptz, 'seen by both', 10, 0, 200, true, NULL, NULL, 7, 401, 'dealInsights.leadResearch', 'ab', '1, 14000'),
        (?::timestamptz, 'credit ran out', 20, 1, 402, false, 'CREDIT_EXHAUSTED', 'brave.search: Brave API returned HTTP 402', NULL, 120, 'agent', 'cd', '0, 0'),
        (?::timestamptz, 'no network', 10, 0, NULL, false, 'NETWORK', 'brave.search: Brave API request failed before a response', NULL, 15000, 'direct', NULL, NULL),
        (?::timestamptz, 'too slow', 10, 0, NULL, false, 'NETWORK', 'brave.search: Brave API request timed out', NULL, 15001, 'direct', NULL, NULL),
        (?::timestamptz, 'gateway page', 10, 0, 200, true, 'INVALID_JSON', 'brave.search: Brave API returned an unreadable or invalid JSON response', NULL, 90, 'bad source!', NULL, 'n/a'),
        (?::timestamptz, 'server error', 10, 0, 503, false, 'HTTP_503', 'brave.search: Brave API returned HTTP 503', NULL, 30, 'direct', NULL, NULL)`,
        params: [at(t + 405), at(t + 60_000), at(t + 120_000), at(t + 180_000), at(t + 240_000), at(t + 300_000)] });

    await journalMigration.up(ctx);

    expect((await rows(`SELECT to_regclass('brave.calls') AS calls, (SELECT count(*)::int FROM pg_namespace WHERE nspname = 'brave') AS schemas`))[0]).toEqual({ calls: null, schemas: 0 });
    const all = await rows(journal);
    expect(all.map((r: any) => [r.query, r.source, r.agent_id, r.http_status, r.error_kind, r.error_code, r.results, r.ms])).toEqual([
        ['seen by both', 'dealInsights.leadResearch', 'ab', 200, null, null, 7, 400],
        ['credit ran out', 'agent', 'cd', 402, 'http', 'CREDIT_EXHAUSTED', null, 120],
        ['no network', 'direct', null, null, 'transport', null, null, 15000],
        ['too slow', 'direct', null, null, 'timeout', null, null, 15001],
        ['gateway page', null, null, 200, 'response', null, null, 90],
        ['server error', 'direct', null, 503, 'http', null, null, 30],
        [null, null, 'ab', 200, null, null, null, 300],
    ]);
    expect(all[0].params).toEqual({ count: '10', offset: '0' });
    expect(all[0].first_byte_ms).toBe(350);
    expect(all[0].quota[0].remaining).toBe(14000);
    expect(all[1].params).toEqual({ count: '20', offset: '1' });
    expect(all[1].quota).toEqual([
        { windowSeconds: null, limit: null, remaining: 0, resetSeconds: null }, { windowSeconds: null, limit: null, remaining: 0, resetSeconds: null },
    ]);
    expect(all[4].quota).toBeNull();
    const totals = await ctx.fns.braveUsage.totals({ days: 366 });
    expect(totals.total).toMatchObject({ requests: 7, billed: 3, failed: 5 });
    // a second run finds nothing to move and changes nothing
    await journalMigration.up(ctx);
    expect(await rows('SELECT count(*)::int AS n FROM brave_usage_requests')).toEqual([{ n: 7 }]);
});

test('code saved before the migration ran still counts the request', async () => {
    const { ctx, rows } = await fixture();
    globalThis.fetch = (async () => found(1)) as unknown as typeof fetch;
    await ctx.fns.procs.db.exec({ sql: 'ALTER TABLE brave_usage_requests DROP COLUMN query, DROP COLUMN params, DROP COLUMN source, DROP COLUMN results, DROP COLUMN error_code' });
    try {
        await ctx.fns.brave.search({ query: 'before the migration' });
        expect(await rows('SELECT http_status, error_kind FROM brave_usage_requests')).toEqual([{ http_status: 200, error_kind: null }]);
    } finally { await journalMigration.up(ctx); } // the columns back for the tests that follow in this process
    await ctx.fns.brave.search({ query: 'after the migration' });
    expect((await rows('SELECT query FROM brave_usage_requests ORDER BY started_at, finished_at')).map((r: any) => r.query)).toEqual([null, 'after the migration']);
});

test('quota parsing preserves zero but never invents missing values', async () => {
    const { ctx } = await fixture();
    expect(await ctx.fns.braveUsage.quota({ headers: new Headers({ 'retry-after': '15' }) })).toEqual([]);
    expect(await ctx.fns.braveUsage.quota({ headers: new Headers({ 'x-ratelimit-remaining': '0' }) })).toEqual([
        { windowSeconds: null, limit: null, remaining: 0, resetSeconds: null },
    ]);
});
