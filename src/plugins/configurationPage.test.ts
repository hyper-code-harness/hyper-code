import {test,expect} from 'bun:test';
import { mkTestCtx } from '../_testCtx.entry';
import post from './$route_$name_config_POST';
import get from './$route_$name_config_GET';
import catalog from './page';
import publicOrigin from '../http/publicOrigin';
const config={name:'demo',widget:'demo.widget',secrets:[{name:'access',ref:'secret://demo/access',title:'<Access>',required:true,configured:false}],settings:[{name:'demo.enabled',key:'enabled',module:'demo',descriptor:{type:'boolean',title:'<Enable>'},currentValue:true,source:'db',secret:false,configured:true},{name:'demo.token',key:'token',module:'demo',descriptor:{type:'secret'},currentValue:'NEVER-EXPOSE',source:'env',secret:true,configured:true},{name:'demo.mode',key:'mode',module:'demo',descriptor:{type:'enum',options:['<fast>','slow']},currentValue:'<fast>',source:'default',secret:false,configured:true}]};
function fixture(){const calls:unknown[]=[];let widgets=0;const ctx={fns:{http:{publicOrigin:(o:any)=>publicOrigin({state:{}} as any,null,o)},plugins:{configuration:async()=>config,saveConfiguration:async(o:unknown)=>{calls.push(o);return config;}},demo:{widget:async(o:unknown)=>{widgets++;expect(o).toEqual({});return '<strong>Widget</strong>';}}}} as any;return {ctx,calls,widgets:()=>widgets};}
function request(body:string,headers:Record<string,string>={}){return new Request('http://localhost/plugins/demo/config',{method:'POST',headers:{origin:'http://localhost','content-type':'application/x-www-form-urlencoded',...headers},body});}
async function pageCtx(widget:(o:any)=>unknown=()=>'<strong>Widget</strong>'){const ctx:any=await mkTestCtx();let widgets=0;ctx.state.registry.plugins.configuration=async()=>config;ctx.state.registry.demo={widget:(_c:any,_s:any,o:any)=>{widgets++;return widget(o);}};return {ctx,widgets:()=>widgets};}
test('configuration escapes metadata, renders trusted widget and never renders secret values/inputs',async()=>{const f=await pageCtx();const html:string=await f.ctx.fns.plugins.configurationPage({name:'demo'});expect(html).toContain('&lt;Enable&gt;');expect(html).toContain('&lt;fast&gt;');expect(html).toContain('<strong>Widget</strong>');expect(html).toContain('type="checkbox"');expect(html).toContain('Reset override');expect(html).not.toContain('NEVER-EXPOSE');expect(html).toContain('secret://demo/access');expect(html).toContain('secure chat secret input');expect(html).toContain('&lt;Access&gt;');expect(html).not.toContain('name="access"');expect(html).not.toContain('name="demo.token"');expect(f.widgets()).toBe(1);});
test('widget failure leaves settings usable without reflecting error',async()=>{const f=await pageCtx(()=>{throw Error('SECRET-ERROR')});const html:string=await f.ctx.fns.plugins.configurationPage({name:'demo'});expect(html).toContain('Plugin widget unavailable');expect(html).toContain('Save settings');expect(html).not.toContain('SECRET-ERROR');});
test('config GET never installs and handles missing configuration',async()=>{const f=fixture();f.ctx.fns.plugins.list=async()=>[];const result=await get(f.ctx,null,{req:new Request('http://localhost/plugins/missing/config'),params:{name:'missing'}});expect(result).toBeInstanceOf(Response);expect((result as Response).status).toBe(404);});
test('legacy config GET redirects without resolving settings or running widget',async()=>{const f=fixture();f.ctx.fns.plugins.list=async()=>[{name:'demo'}];f.ctx.fns.plugins.configuration=()=>{throw Error('must not resolve')};const result=await get(f.ctx,null,{req:new Request('http://localhost/plugins/demo/config'),params:{name:'demo'}});expect(result.status).toBe(302);expect(result.headers.get('location')).toBe('/plugins/demo?tab=settings');expect(f.widgets()).toBe(0);});
test('POST bounds body and rejects cross-origin/content-type/duplicate/mixed reset',async()=>{for(const [body,headers,status] of [['',{'origin':'http://evil'},403],['',{'sec-fetch-site':'cross-site'},403],['',{'content-type':'application/json'},415],['x'.repeat(32769),{},413],['demo.enabled=true&demo.enabled=false',{},400],['reset=demo.enabled&demo.mode=slow',{},400]] as [string,Record<string,string>,number][]){const f=fixture();const r=await post(f.ctx,null,{req:request(body,headers),params:{name:'demo'}});expect(r.status).toBe(status);expect(f.calls).toHaveLength(0);}});
test('POST forwards fully-qualified form fields or reset separately and redirects',async()=>{const f=fixture();expect((await post(f.ctx,null,{req:request('demo.mode=slow'),params:{name:'demo'}})).status).toBe(303);expect(f.calls).toEqual([{name:'demo',values:{'demo.mode':'slow'}}]);await post(f.ctx,null,{req:request('reset=demo.enabled'),params:{name:'demo'}});expect(f.calls[1]).toEqual({name:'demo',reset:'demo.enabled'});});
test('POST validation errors do not echo secret submitted data',async()=>{const f=fixture();f.ctx.fns.plugins.saveConfiguration=()=>{throw Error('submitted SECRET')};const r=await post(f.ctx,null,{req:request('foreign.key=SECRET'),params:{name:'demo'}});expect(r.status).toBe(400);expect(await r.text()).not.toContain('SECRET');});
test('Configure links only for mounted offline inventory, metadata only; icon uses Phosphor',async()=>{let metadata=0;const ctx={fns:{plugins:{providers:async()=>[],list:async()=>[{name:'demo',path:'/mock/demo',icon:'ph-heartbeat'}],installed:async()=>({plugins:[{name:'unmounted'}],errors:[]}),readMetadata:async()=>{metadata++;return {procs:{configuration:{settings:['demo.enabled']}}}}}}} as any;const html=await catalog(ctx,null,{tab:'installed'});expect(html).toContain('href="/plugins/demo?tab=settings"');expect(html).not.toContain('/plugins/unmounted?tab=settings');expect(html).toContain('<i class="ph ph-heartbeat"');expect(metadata).toBe(1);await catalog(ctx,null,{});expect(metadata).toBe(1);});

test('configuration page is built from w widgets: field, select, input, textarea, switch, one primary save, resets posted alone',async()=>{
    const richConfig={
        name:'code-safety', widget:null, secrets:[{name:'codeSafety.token',title:'API token',ref:'secret://code-safety/token',description:'Token for the gate service.',configured:false}],
        settings:[
            {name:'codeSafety.enabled',key:'enabled',module:'codeSafety',descriptor:{type:'boolean',title:'Enable Code Safety',description:'Turn checks on or off.',env:'HYPER_CS_ENABLED'},currentValue:true,source:'default',secret:false,configured:true},
            {name:'codeSafety.failThreshold',key:'failThreshold',module:'codeSafety',descriptor:{type:'enum',title:'Fail threshold',description:'Minimum severity that fails a check.',options:['error','warning']},currentValue:'warning',source:'db',secret:false,configured:true},
            {name:'codeSafety.projectRoot',key:'projectRoot',module:'codeSafety',descriptor:{type:'string',title:'Project root',description:'Workspace directory.'},currentValue:'/repo',source:'default',secret:false,configured:true},
            {name:'codeSafety.timeoutMs',key:'timeoutMs',module:'codeSafety',descriptor:{type:'number',title:'Timeout ms',min:100,max:60000},currentValue:5000,source:'env',secret:false,configured:true},
            {name:'codeSafety.notes',key:'notes',module:'codeSafety',descriptor:{type:'text',title:'Notes',description:'Multiline notes.'},currentValue:'line1',source:'default',secret:false,configured:true},
        ],
    };
    const ctx:any=await mkTestCtx();
    ctx.state.registry.plugins.configuration=async()=>richConfig;
    const html:string=await ctx.fns.plugins.configurationPage({name:'code-safety'});
    // Every control is the w widget, not hand-written markup.
    expect(html).toContain('class="w-field"');
    expect(html).toContain('<select class="w-select" data-width="fill"');
    expect(html).toContain('<input class="w-input" data-width="short"');
    expect(html).toContain('class="w-textarea"');
    expect(html).toContain('class="w-switch"');
    expect(html).toContain('class="w-card');
    expect(html).not.toContain('pl-cfg');
    expect(html).toContain('for="codeSafety.failThreshold"');
    // One primary action; the reset button submits the separate reset form alone.
    expect(html.match(/data-tone="primary"/g)?.length).toBe(1);
    expect(html).toContain('form="plugin-configuration-reset"');
    expect(html).toContain('name="reset" value="codeSafety.failThreshold"');
    expect(html).toContain('<form id="plugin-configuration" method="POST" action="/plugins/code-safety/config">');
    let depth=0;
    for (const m of html.matchAll(/<\/?form\b/g)) { depth += m[0]==='<form'?1:-1; expect(depth).toBeLessThanOrEqual(1); }
    expect(depth).toBe(0);
    // Secrets: status only, never a value field.
    expect(html).toContain('API token');
    expect(html).toContain('Not configured');
    expect(html).not.toContain('name="codeSafety.token"');
});

test('empty configuration renders clean empty state without save form',async()=>{
    const ctx:any=await mkTestCtx();
    ctx.state.registry.plugins.configuration=async()=>({name:'empty',widget:null,secrets:[],settings:[]});
    const html:string=await ctx.fns.plugins.configurationPage({name:'empty'});
    expect(html).toContain('No configurable settings declared for this plugin.');
    expect(html).toContain('class="w-empty"');
    expect(html).not.toContain('Save settings');
});
