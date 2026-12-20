import { test, expect, describe } from 'bun:test';
import { mkTestCtx } from '../_testCtx.entry';

describe('GET /agent/:id', () => {
    test('404 when agent does not exist', async () => {
        const ctx = await mkTestCtx();
        const res = await ctx.fns.procs.http.dispatch({ url: '/agent/nope' });
        expect(res.status).toBe(404);
    });

    test('loads agent from session storage when missing from runtime state', async () => {
        const ctx = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: 'db-model', systemPrompt: '' });
        await ctx.fns.session.save({ agent });
        delete (ctx.state as any).agent?.[agent.id]; // force the session.load path

        const res = await ctx.fns.procs.http.dispatch({ url: '/agent/' + agent.id });
        expect(res.status).toBe(200);
        const html = await res.text();
        expect((ctx.state as any).agent[agent.id]).toBeTruthy();
        expect(html).toContain(agent.id);
        expect(html).toContain('db-model');
    });

    test('renders the provider icon as a model-picker trigger', async () => {
        const ctx: any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: 'mock:test', systemPrompt: '' });
        await ctx.fns.session.save({ agent });

        const res = await ctx.fns.procs.http.dispatch({ url: '/agent/' + agent.id });
        const html = await res.text();
        expect(html).toContain('hx-popup="agent.modelPicker"');
        expect(html).toContain('Change model: mock:test');
    });

    test('renders only the bounded initial window with #msg-head when history exceeds 35 events', async () => {
        const ctx: any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: 'mock:test', systemPrompt: '' });
        for (let i = 0; i < 60; i++) {
            await ctx.fns.session.appendEvent({ id: agent.id, event: { type: 'user', text: `msg-marker-${i}` } });
        }

        const res = await ctx.fns.procs.http.dispatch({
            url: '/agent/' + agent.id,
            headers: { 'hx-request': 'true', 'hx-target': 'main#main' },
        });
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain('id="msg-head"');
        expect(html).toContain(`/agent/${agent.id}/events.html?before=25&limit=50`);
        expect(html).toContain('msg-marker-59');
        expect(html).toContain('msg-marker-25');
        expect(html).not.toContain('msg-marker-24');
        expect(html).not.toContain('msg-marker-0');
    });

    test('omits #msg-head when all events fit inside the initial window', async () => {
        const ctx: any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: 'mock:test', systemPrompt: '' });
        for (let i = 0; i < 10; i++) {
            await ctx.fns.session.appendEvent({ id: agent.id, event: { type: 'user', text: `short-msg-${i}` } });
        }

        const res = await ctx.fns.procs.http.dispatch({
            url: '/agent/' + agent.id,
            headers: { 'hx-request': 'true', 'hx-target': 'main#main' },
        });
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).not.toContain('id="msg-head"');
        expect(html).toContain('short-msg-0');
        expect(html).toContain('short-msg-9');
    });

});
