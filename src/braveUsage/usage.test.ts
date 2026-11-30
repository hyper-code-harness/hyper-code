import { expect, test } from 'bun:test';
import { mkTestCtx } from '../_testCtx.entry';
import braveSearch from '../../plugins/brave/src/brave/search';
import webSearch from '../../plugins/websearch/src/websearch/search';
import migration from './$migration_20331122100000_brave_usage';

const privateQuery = 'private-query-marker';
const privateKey = 'private-key-marker';
const privateBody = 'private-body-marker';
const privateHeader = 'private-header-marker';
const address = '/rpc/braveUsage.page';

async function fixture() {
    const ctx = await mkTestCtx({ env: { BRAVE_SEARCH_API_KEY: privateKey } });
    await migration.up(ctx); // Test DB reset truncates seed rows after each test.
    const owner = { id: 'test-owner', role: 'owner', email: 'private-email-marker@example.test' };
    const member = { id: 'test-member', role: 'member' };
    ctx.state.registry.auth.currentUser = async (_c: Context, _s: Session, { req }: { req: Request }) => {
        const role = req.headers.get('x-test-auth');
        return { required: true, user: role === 'owner' ? owner : role === 'member' ? member : role === 'disabled' ? { ...owner, disabledAt: 1 } : null };
    };
    ctx.state.registry.auth.verifyCsrf = async (_c: Context, _s: Session, { token }: { token: string }) => token === 'fixture-csrf';
    ctx.state.registry.brave = { search: braveSearch };
    ctx.state.registry.websearch = { search: webSearch };
    const as = (role: string, method = 'GET', csrf = '') => {
        const c = Object.create(ctx);
        c.session = { req: new Request('http://localhost/rpc', { method, headers: { 'x-test-auth': role, 'x-csrf-token': csrf } }) };
        return c;
    };
    const configure = (enabled: boolean, role = 'owner', csrf = 'fixture-csrf') => ctx.fns.procs.http.dispatch({
        method: 'POST', url: '/rpc', headers: { 'x-test-auth': role, 'x-csrf-token': csrf, 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'braveUsage.configure', params: { enabled } }),
    });
    return { ctx, as, configure, owner };
}

test('one row per outbound request across both search layers, no sensitive payload, errors and quotas', async () => {
    const { ctx, as, configure } = await fixture();
    const fromAgent = Object.create(ctx);
    fromAgent.session = { agentId: 'testagent', kind: 'agent' };
    const oldFetch = globalThis.fetch;
    let sends = 0;
    let next: () => Response = () => Response.json({ query: { original: privateQuery }, web: { results: [{
        title: privateBody, url: `https://example.test/?token=${privateQuery}`,
    }] } }, { headers: {
        'X-RateLimit-Policy': '1;w=1, 15000;w=2592000', 'X-RateLimit-Limit': '1, 15000',
        'X-RateLimit-Remaining': '0, 14523', 'X-RateLimit-Reset': '1, 1234567', 'Set-Cookie': privateHeader,
    } });
    const success = next;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
        if (!url.startsWith('https://api.search.brave.com/res/v1/web/search?')) throw new Error('Unexpected mock destination');
        expect(new Headers(init.headers).get('x-subscription-token')).toBe(privateKey);
        expect(new URL(url).searchParams.get('q')).toBe(privateQuery);
        expect(init.redirect).toBe('error');
        sends++;
        return next();
    }) as typeof fetch;
    try {
        const pre = await ctx.fns.procs.db.select({ sql: "SELECT to_regclass('brave_usage_requests') AS name" });
        expect(pre[0].name).toBe('brave_usage_requests');
        const q = { query: privateQuery };
        await expect(fromAgent.fns.brave.search({ query: ' ' })).rejects.toThrow('query is required');
        expect((await fromAgent.fns.websearch.search({ ...q, engine: 'brave' })).results[0].title).toBe(privateBody);
        next = () => new Response(privateBody, { status: 429, headers: {
            'x-ratelimit-policy': '1;w=1, 15000;w=2592000', 'x-ratelimit-remaining': `0, ${privateHeader}`,
            'x-ratelimit-reset': '1',
        } });
        await expect(as('owner').fns.brave.search(q)).rejects.toThrow(/^brave.search: Brave API returned HTTP 429$/);
        next = () => { throw new Error(privateKey + privateQuery); };
        await expect(ctx.fns.brave.search(q)).rejects.toThrow(/^brave.search: Brave API request failed before a response$/);
        next = () => { throw new DOMException(privateQuery, 'TimeoutError'); };
        await expect(ctx.fns.brave.search(q)).rejects.toThrow(/^brave.search: Brave API request timed out$/);
        next = () => new Response(privateBody);
        await expect(ctx.fns.brave.search(q)).rejects.toThrow(/^brave.search: Brave API returned an unreadable or invalid JSON response$/);
        expect((await configure(false)).status).toBe(200);
        next = success;
        await fromAgent.fns.brave.search(q);
        expect(sends).toBe(6);
        const rows = await ctx.fns.procs.db.select({ sql: 'SELECT * FROM brave_usage_requests ORDER BY started_at' });
        expect(rows).toHaveLength(5);
        expect(rows.map((r: any) => [r.http_status, r.error_kind])).toEqual([[200, null], [429, 'http'], [null, 'transport'], [null, 'timeout'], [200, 'response']]);
        expect(rows[0].agent_id).toBe('testagent');
        expect(rows[1].client_id).toBe('test-owner');
        expect(rows[2].agent_id).toBeNull();
        expect(rows[2].client_id).toBeNull();
        expect(rows[0].quota[1]).toEqual({ limit: 15000, windowSeconds: 2592000, remaining: 14523, resetSeconds: 1234567 });
        expect(rows[1].quota[1]).toEqual({ limit: 15000, windowSeconds: 2592000, remaining: null, resetSeconds: null });
        expect(rows.every((r: any) => Number(r.finished_at) >= Number(r.started_at))).toBe(true);
        expect(rows[2].responded_at).toBeNull();
        for (const value of [privateQuery, privateKey, privateBody, privateHeader, 'private-email-marker', 'api.search.brave.com']) {
            expect(JSON.stringify(rows)).not.toContain(value);
        }
        const model = await as('owner').fns.braveUsage.page({ onlyModel: true, days: 1 });
        expect(model.note).toContain('на паузе');
        expect(model.sections[0].rows[0]).toEqual(['5', '4', '1', '2']);
        expect(model.sections.find((s: any) => s.title === 'Квота Brave').rows).toEqual([]);
    } finally { globalThis.fetch = oldFetch; }
});

test('only an authenticated owner may configure or see counts through the view and Canvas', async () => {
    const { ctx, as, configure, owner } = await fixture();
    expect((await configure(true, 'member')).status).toBe(400);
    expect((await configure(true, 'disabled')).status).toBe(400);
    expect((await configure(true, 'owner', 'bad')).status).toBe(403);
    expect((await configure(true, 'anonymous')).status).toBe(401);
    await expect(as('owner').fns.braveUsage.configure({ enabled: true })).rejects.toThrow('POST');
    await expect(as('member').fns.braveUsage.page({ onlyModel: true })).rejects.toThrow('instance owner');
    const sql = 'SELECT enabled, first_enabled_at FROM brave_usage_control WHERE singleton';
    const original = (await ctx.fns.procs.db.select({ sql }))[0];
    expect(original.enabled).toBe(true);
    expect((await configure(false, 'member')).status).toBe(400);
    expect((await ctx.fns.procs.db.select({ sql }))[0]).toEqual(original);
    expect((await configure(false)).status).toBe(200);
    await migration.up(ctx);
    expect((await ctx.fns.procs.db.select({ sql }))[0]).toEqual({ ...original, enabled: false });
    const get = (role: string) => ctx.fns.procs.http.dispatch({ method: 'GET', url: address, headers: { 'x-test-auth': role, 'hx-request': 'true' } });
    expect(await (await get('owner')).text()).toContain('За этот период пока нет записей');
    expect(await (await get('member')).text()).not.toContain('За этот период пока нет записей');
    expect((await get('anonymous')).status).toBe(401);
    const spoof = await as('member').fns.rpc.render({ url: address, user: owner });
    expect(spoof.status).not.toBe(200);
    expect(spoof.html).not.toContain('За этот период пока нет записей');
    const agent = await as('owner').fns.agent.start({ model: 'mock:echo' });
    await as('owner').fns.session.save({ agent });
    const tab = await as('owner').fns.canvas.show({ agentId: agent.id, args: { fn: 'braveUsage.page' } });
    expect(tab.address).toBe(address);
    const panel = async (role: string) => (await ctx.fns.procs.http.dispatch({
        method: 'GET', url: `/canvas/${agent.id}/panel`, headers: { 'x-test-auth': role },
    })).text();
    expect(await panel('owner')).toContain('За этот период пока нет записей');
    expect(await panel('member')).not.toContain('За этот период пока нет записей');
    expect(await ctx.fns.canvas.panelHtml({ agentId: agent.id })).not.toContain('За этот период пока нет записей');
});

test('quota parsing preserves zero but never invents missing values', async () => {
    const { ctx } = await fixture();
    expect(await ctx.fns.braveUsage.quota({ headers: new Headers({ 'retry-after': '15' }) })).toEqual([]);
    expect(await ctx.fns.braveUsage.quota({ headers: new Headers({ 'x-ratelimit-remaining': '0' }) })).toEqual([
        { windowSeconds: null, limit: null, remaining: 0, resetSeconds: null },
    ]);
});
