import { expect, test } from 'bun:test';
import { mkTestCtx } from '../_testCtx.entry';

test('Google Interactions: client uses node bearer, host uses Google bearer, SSE returns to client', async () => {
    const ctx = await mkTestCtx();
    const r: any = ctx.state.registry;
    const id = 'gemini-4-hydrogen';
    r.llm.listModels = async () => ({ 'google-ultra': [`google-ultra/work:${id}`] });
    r.node.list = async () => [];
    const catalog = await ctx.fns.node.catalog({ providers: ['google-ultra'] });
    expect(catalog[0]?.api).toBe('interactions');
    expect(await ctx.fns.node.catalog({ providers: ['codex'] })).toEqual([]);
    r.node.get = async () => ({ enabled: true, url: 'https://host.test/node/v1', catalog });
    r.node.token = async () => 'client-test';
    r.node.authorize = async (_c: any, _s: any, {req}: any) => {
        expect(req.headers.get('authorization')).toBe('Bearer client-test');
        return {ok:true, client:{name:'client',providers:['google-ultra']}, hops:0};
    };
    r.llm.getGoogleUltraOAuthToken = async (_c: any, _s: any, {account}: any) => {
        expect(account).toBe('work');
        return 'host-test';
    };
    r.llmUsage = {};
    r.llm.accountAuthHealth = async () => {};
    r.llm.resolveReasoningEffort = async () => ({applied:'off'});
    r.agent.buildLlmRequest = async () => ({system:'test', messages:[{role:'user', content:'hello'}]});
    r.agent.wireTools = () => [];
    r.llm.connectFetch = async (_c: any, _s: any, {url,init}: any) => {
        expect(url).toBe('https://host.test/node/v1/interactions');
        return ctx.fns.procs.http.dispatch({method:'POST',url:new URL(url).pathname,headers:init.headers,body:init.body});
    };
    const original = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: any) => {
        expect(url).toEndWith('/interactions:createPerUserQuota');
        expect(init.headers.authorization).toBe('Bearer host-test');
        expect(JSON.parse(init.body).model).toBe(id);
        const events = [{event_type:'step.start',index:0,step:{type:'model_output'}},{event_type:'step.delta',index:0,delta:{type:'text',text:'hello'}},{event_type:'interaction.completed',interaction:{status:'completed'}}];
        return new Response(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join(''),{headers:{'content-type':'text/event-stream'}});
    }) as any;
    try {
        const result = await ctx.fns.llm.streamGoogleUltra({ agent: {model:`hyper/host:${id}`} as any });
        expect(result.text).toBe('hello');
    } finally { globalThis.fetch = original; }
});
