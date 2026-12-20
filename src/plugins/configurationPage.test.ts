import {test,expect} from 'bun:test';
import page from './configurationPage';
import post from './$route_$name_config_POST';
import get from './$route_$name_config_GET';
import catalog from './page';
import publicOrigin from '../http/publicOrigin';
const config={name:'demo',widget:'demo.widget',secrets:[{name:'access',ref:'secret://demo/access',title:'<Access>',required:true,configured:false}],settings:[{name:'demo.enabled',key:'enabled',module:'demo',descriptor:{type:'boolean',title:'<Enable>'},currentValue:true,source:'db',secret:false,configured:true},{name:'demo.token',key:'token',module:'demo',descriptor:{type:'secret'},currentValue:'NEVER-EXPOSE',source:'env',secret:true,configured:true},{name:'demo.mode',key:'mode',module:'demo',descriptor:{type:'enum',options:['<fast>','slow']},currentValue:'<fast>',source:'default',secret:false,configured:true}]};
function fixture(){const calls:unknown[]=[];let widgets=0;const ctx={fns:{http:{publicOrigin:(o:any)=>publicOrigin({state:{}} as any,null,o)},plugins:{configuration:async()=>config,saveConfiguration:async(o:unknown)=>{calls.push(o);return config;}},demo:{widget:async(o:unknown)=>{widgets++;expect(o).toEqual({});return '<strong>Widget</strong>';}}}} as any;return {ctx,calls,widgets:()=>widgets};}
function request(body:string,headers:Record<string,string>={}){return new Request('http://localhost/plugins/demo/config',{method:'POST',headers:{origin:'http://localhost','content-type':'application/x-www-form-urlencoded',...headers},body});}
test('configuration escapes metadata, renders trusted widget and never renders secret values/inputs',async()=>{const f=fixture();const html=await page(f.ctx,null,{name:'demo'});expect(html).toContain('&lt;Enable&gt;');expect(html).toContain('&lt;fast&gt;');expect(html).toContain('<strong>Widget</strong>');expect(html).toContain('type="checkbox"');expect(html).toContain('Reset override');expect(html).not.toContain('NEVER-EXPOSE');expect(html).toContain('secret://demo/access');expect(html).toContain('secure chat secret input');expect(html).toContain('&lt;Access&gt;');expect(html).not.toContain('name="access"');expect(html).not.toContain('name="demo.token"');expect(f.widgets()).toBe(1);});
test('widget failure leaves settings usable without reflecting error',async()=>{const f=fixture();f.ctx.fns.demo.widget=()=>{throw Error('SECRET-ERROR')};const html=await page(f.ctx,null,{name:'demo'});expect(html).toContain('Plugin widget unavailable');expect(html).toContain('Save settings');expect(html).not.toContain('SECRET-ERROR');});
test('config GET never installs and handles missing configuration',async()=>{const f=fixture();f.ctx.fns.plugins.list=async()=>[];const result=await get(f.ctx,null,{req:new Request('http://localhost/plugins/missing/config'),params:{name:'missing'}});expect(result).toBeInstanceOf(Response);expect((result as Response).status).toBe(404);});
test('legacy config GET redirects without resolving settings or running widget',async()=>{const f=fixture();f.ctx.fns.plugins.list=async()=>[{name:'demo'}];f.ctx.fns.plugins.configuration=()=>{throw Error('must not resolve')};const result=await get(f.ctx,null,{req:new Request('http://localhost/plugins/demo/config'),params:{name:'demo'}});expect(result.status).toBe(302);expect(result.headers.get('location')).toBe('/plugins/demo?tab=settings');expect(f.widgets()).toBe(0);});
test('POST bounds body and rejects cross-origin/content-type/duplicate/mixed reset',async()=>{for(const [body,headers,status] of [['',{'origin':'http://evil'},403],['',{'sec-fetch-site':'cross-site'},403],['',{'content-type':'application/json'},415],['x'.repeat(32769),{},413],['demo.enabled=true&demo.enabled=false',{},400],['reset=demo.enabled&demo.mode=slow',{},400]] as [string,Record<string,string>,number][]){const f=fixture();const r=await post(f.ctx,null,{req:request(body,headers),params:{name:'demo'}});expect(r.status).toBe(status);expect(f.calls).toHaveLength(0);}});
test('POST forwards fully-qualified form fields or reset separately and redirects',async()=>{const f=fixture();expect((await post(f.ctx,null,{req:request('demo.mode=slow'),params:{name:'demo'}})).status).toBe(303);expect(f.calls).toEqual([{name:'demo',values:{'demo.mode':'slow'}}]);await post(f.ctx,null,{req:request('reset=demo.enabled'),params:{name:'demo'}});expect(f.calls[1]).toEqual({name:'demo',reset:'demo.enabled'});});
test('POST validation errors do not echo secret submitted data',async()=>{const f=fixture();f.ctx.fns.plugins.saveConfiguration=()=>{throw Error('submitted SECRET')};const r=await post(f.ctx,null,{req:request('foreign.key=SECRET'),params:{name:'demo'}});expect(r.status).toBe(400);expect(await r.text()).not.toContain('SECRET');});
test('Configure links only for mounted offline inventory, metadata only; icon uses Phosphor',async()=>{let metadata=0;const ctx={fns:{plugins:{providers:async()=>[],list:async()=>[{name:'demo',path:'/mock/demo',icon:'ph-heartbeat'}],installed:async()=>({plugins:[{name:'unmounted'}],errors:[]}),readMetadata:async()=>{metadata++;return {procs:{configuration:{settings:['demo.enabled']}}}}}}} as any;const html=await catalog(ctx,null,{tab:'installed'});expect(html).toContain('href="/plugins/demo?tab=settings"');expect(html).not.toContain('/plugins/unmounted?tab=settings');expect(html).toContain('<i class="ph ph-heartbeat"');expect(metadata).toBe(1);await catalog(ctx,null,{});expect(metadata).toBe(1);});

test('configuration uses w.* control classes, aligned switch, secondary reset, and accessible associations',async()=>{
    const richConfig={
        name:'code-safety',
        widget:null,
        secrets:[],
        settings:[
            {name:'codeSafety.enabled',key:'enabled',module:'codeSafety',descriptor:{type:'boolean',title:'Enable Code Safety',description:'Turn checks on or off.',env:'HYPER_CS_ENABLED'},currentValue:true,source:'default',secret:false,configured:true},
            {name:'codeSafety.failThreshold',key:'failThreshold',module:'codeSafety',descriptor:{type:'enum',title:'Fail threshold',description:'Minimum severity that fails a check.',options:['error','warning','info'],env:'HYPER_CS_THRESHOLD'},currentValue:'error',source:'db',secret:false,configured:true},
            {name:'codeSafety.projectRoot',key:'projectRoot',module:'codeSafety',descriptor:{type:'string',title:'Project root',description:'Workspace directory.'},currentValue:'/repo',source:'default',secret:false,configured:true},
            {name:'codeSafety.timeoutMs',key:'timeoutMs',module:'codeSafety',descriptor:{type:'number',title:'Timeout ms',min:100,max:60000},currentValue:5000,source:'env',secret:false,configured:true},
            {name:'codeSafety.notes',key:'notes',module:'codeSafety',descriptor:{type:'text',title:'Notes',description:'Multiline notes.'},currentValue:'line1',source:'default',secret:false,configured:true},
        ],
    };
    const ctx={fns:{plugins:{configuration:async()=>richConfig}}} as any;
    const html=await page(ctx,null,{name:'code-safety'});
    // Bordered w-select and w-input / w-textarea controls
    expect(html).toContain('class="w-select pl-cfg-select"');
    expect(html).toContain('class="w-input pl-cfg-input"');
    expect(html).toContain('class="w-textarea pl-cfg-textarea"');
    // Switch control with explicit label for/id and aria-describedby
    expect(html).toContain('class="pl-cfg-switch"');
    expect(html).toContain('role="switch"');
    expect(html).toContain('<label class="pl-cfg-label" for="codeSafety.enabled">Enable Code Safety</label>');
    expect(html).toContain('aria-describedby="codeSafety.enabled-desc"');
    expect(html).toContain('id="codeSafety.enabled-desc"');
    // Secondary small reset vs single primary save button
    expect(html).toContain('class="w-btn pl-cfg-reset" data-tone="neutral" data-size="sm"');
    expect(html).toContain('aria-label="Reset override for Fail threshold"');
    expect(html).toContain('class="w-btn pl-cfg-save" data-tone="primary" data-size="md"');
    expect(html.match(/data-tone="primary"/g)?.length).toBe(1);
    // Named save form, no nested forms
    expect(html).toContain('id="plugin-configuration" class="pl-cfg-actions" method="POST" action="/plugins/code-safety/config" aria-labelledby="plugin-settings-heading"');
    let formDepth = 0;
    for (const m of html.matchAll(/<\/?form\b/g)) {
        formDepth += m[0] === '<form' ? 1 : -1;
        expect(formDepth).toBeLessThanOrEqual(1);
    }
    expect(formDepth).toBe(0);
});

test('empty configuration renders clean empty state without save form',async()=>{
    const ctx={fns:{plugins:{configuration:async()=>({name:'empty',widget:null,secrets:[],settings:[]})}}} as any;
    const html=await page(ctx,null,{name:'empty'});
    expect(html).toContain('No configurable settings declared for this plugin.');
    expect(html).not.toContain('Save settings');
});
