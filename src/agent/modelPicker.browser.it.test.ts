import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import { hasTestChrome, requireHeadlessChrome, type HeadlessChrome } from "../../test/chrome/headless";

let chrome: HeadlessChrome | undefined;
let CDP: string;
beforeAll(async () => {
    if (!hasTestChrome()) return;
    chrome = await requireHeadlessChrome();
    CDP = chrome.url;
});
afterAll(async () => { await chrome?.stop(); });
test.skipIf(!hasTestChrome())("subscription → deduplicated model → shared account, form-only choice in headless Chrome", async () => {
    const ctx: any = await mkTestCtx();
    let selections = 0;
    ctx.fns.llm.claudePoolSelect = async (opts: any) => {
        if (opts.preferredAccount) selections++;
        return {enabled:true, account:"personal", resetsAt:null, accounts:[{account:"work",available:false,resetsAt:null},{account:"personal",available:true,resetsAt:null}]};
    };
    ctx.fns.llm.listModels = async () => ({"claude-code":["claude-code:sonnet","claude-code:opus"],"anthropic-oauth/work":["anthropic-oauth/work:sonnet"]});
    ctx.fns.llm.listAccounts = async () => [{provider:"anthropic-oauth",account:"work",usedPercent:100,planType:"team"},{provider:"anthropic-oauth",account:"personal",usedPercent:10,planType:"max",needsReconnect:true}];
    ctx.fns.node.list = async () => [];
    const html = await ctx.fns.agent.modelPickerHtml({current:"anthropic-oauth/work:sonnet",mode:"form"});
    const actionHtml = await ctx.fns.agent.modelPickerHtml({current:"claude-code/work:sonnet",agentId:"xx"});
    expect(actionHtml).toContain('&quot;claudeAccount&quot;:&quot;personal&quot;');
    expect(actionHtml).not.toContain('data-model-route="claude-code/work:sonnet"');
    const server = Bun.serve({port:0,hostname:"127.0.0.1",fetch:()=>new Response(`<!doctype html><body>${html}</body>`,{headers:{"content-type":"text/html"}})});
    let tab: any; let ws: WebSocket | undefined;
    try {
        tab = await (await fetch(`${CDP}/json/new?${encodeURIComponent(`http://127.0.0.1:${server.port}/`)}`,{method:"PUT"})).json();
        ws = new WebSocket(tab.webSocketDebuggerUrl);
        await new Promise((resolve,reject)=>{ws!.onopen=resolve;ws!.onerror=reject;});
        let id=0; const pending = new Map<number,(v:any)=>void>();
        ws.onmessage=e=>{const m=JSON.parse(String(e.data));pending.get(m.id)?.(m.result?.result?.value);};
        const evaluate=(expression:string)=>new Promise<any>(resolve=>{pending.set(++id,resolve);ws!.send(JSON.stringify({id,method:"Runtime.evaluate",params:{expression,returnByValue:true}}));});
        for(let i=0;i<100&&!await evaluate("!!document.querySelector('[data-model-picker]')");i++)await Bun.sleep(30);
        const result=await evaluate(`(()=>{
            const tabs=[...document.querySelectorAll('[data-picker-model-tab]')];
            tabs[1].click();
            const panel=[...document.querySelectorAll('[data-picker-model-panel]')].find(p=>!p.hidden);
            const spent=panel.querySelector('[data-claude-account=work]');spent.click();
            const before=document.querySelector('input[name=model]').value;
            panel.querySelector('[data-claude-account=personal]').click();
            return {providers:document.querySelectorAll('[data-model-provider-tab]').length,models:tabs.length,before,route:document.querySelector('input[name=model]').value,account:document.querySelector('input[name=claudeAccount]').value,disabled:spent.getAttribute('aria-disabled'),text:panel.textContent};
        })()`);
        expect(result.providers).toBe(1); expect(result.models).toBe(2);
        expect(result.before).toBe("claude-code:sonnet");expect(result.route).toBe("claude-code:opus");expect(result.account).toBe("personal");expect(result.disabled).toBe("true");
        expect(result.text).toContain("Current shared Claude account: personal");expect(result.text).toContain("ALL chats + relay");expect(result.text).toContain("Quota exhausted");expect(result.text).toContain("90% left");expect(selections).toBe(0);
    } finally { ws?.close(); if(tab) await fetch(`${CDP}/json/close/${tab.id}`); server.stop(true); }
},20000);

test.skipIf(!hasTestChrome())("switching providers and clicking models highlights strictly one model row at any time", async () => {
    const ctx: any = await mkTestCtx();
    ctx.fns.llm.claudePoolSelect = async () => ({ enabled: false, account: null, accounts: [], resetsAt: null });
    ctx.fns.llm.listModels = async () => ({
        "claude-code": ["claude-code:claude-opus-5", "claude-code:claude-fable-5"],
        codex: ["codex:gpt-6.1-terra", "codex:gpt-6.2-astra"],
    });
    ctx.fns.llm.listAccounts = async () => [
        { provider: "claude-code", account: "default", available: true, usedPercent: 0, planType: "max" },
        { provider: "codex", account: "aileron", available: true, usedPercent: 10, planType: "pro" },
    ];
    ctx.fns.node.list = async () => [];
    const formHtml = await ctx.fns.agent.modelPickerHtml({ current: "claude-code:claude-opus-5", mode: "form" });
    const agentHtml = await ctx.fns.agent.modelPickerHtml({ current: "claude-code:claude-opus-5", mode: "agent", agentId: "a1" });
    const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: (req) => new Response(`<!doctype html><body>${new URL(req.url).pathname === "/agent" ? agentHtml : formHtml}</body>`, { headers: { "content-type": "text/html" } }),
    });
    let tab: any; let ws: WebSocket | undefined;
    try {
        const evalOn = async (path: string, script: string) => {
            tab = await (await fetch(`${CDP}/json/new?${encodeURIComponent(`http://127.0.0.1:${server.port}${path}`)}`, { method: "PUT" })).json();
            ws = new WebSocket(tab.webSocketDebuggerUrl);
            await new Promise((resolve, reject) => { ws!.onopen = resolve; ws!.onerror = reject; });
            let id = 0; const pending = new Map<number, (v: any) => void>();
            ws.onmessage = e => { const m = JSON.parse(String(e.data)); pending.get(m.id)?.(m.result?.result?.value); };
            const evaluate = (expression: string) => new Promise<any>(resolve => { pending.set(++id, resolve); ws!.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true } })); });
            for (let i = 0; i < 100 && !await evaluate("!!document.querySelector('[data-model-picker]')"); i++) await Bun.sleep(30);
            try { return await evaluate(script); } finally { ws.close(); ws = undefined; await fetch(`${CDP}/json/close/${tab.id}`); tab = undefined; }
        };
        const formResult = await evalOn("/", `(() => {
            const highlighted = (root, sel) => [...root.querySelectorAll(sel)].filter(el => el.hasAttribute('aria-current') || el.getAttribute('aria-selected') === 'true').map(el => el.getAttribute('title'));
            const visiblePanel = () => [...document.querySelectorAll('[data-model-provider-panel]')].find(p => !p.hidden);
            const providerTabs = [...document.querySelectorAll('[data-model-provider-tab]')];
            const initial = { providers: highlighted(document, '[data-model-provider-tab]'), models: highlighted(visiblePanel(), '[data-picker-model-tab]') };
            // Click another model in the initially active provider (Claude Code: claude-opus-5 -> claude-fable-5).
            visiblePanel().querySelector('[data-picker-model-tab][title="claude-fable-5"]').click();
            const afterModelClick = highlighted(visiblePanel(), '[data-picker-model-tab]');
            // Switch to Codex, pick gpt-6.1-terra and account aileron.
            providerTabs.find(t => t.getAttribute('title') === 'Codex').click();
            visiblePanel().querySelector('[data-picker-model-tab][title="gpt-6.1-terra"]').click();
            visiblePanel().querySelector('[data-model-route="codex/aileron:gpt-6.1-terra"]').click();
            const afterCodexPick = { providers: highlighted(document, '[data-model-provider-tab]'), models: highlighted(visiblePanel(), '[data-picker-model-tab]'), route: document.querySelector('input[name=model]').value };
            // Switch back to Claude Code and click claude-fable-5 again: claude-opus-5 must NOT stay highlighted.
            providerTabs.find(t => t.getAttribute('title') === 'Claude Code').click();
            visiblePanel().querySelector('[data-picker-model-tab][title="claude-fable-5"]').click();
            const afterSwitchBack = { providers: highlighted(document, '[data-model-provider-tab]'), models: highlighted(visiblePanel(), '[data-picker-model-tab]') };
            return { initial, afterModelClick, afterCodexPick, afterSwitchBack };
        })()`);
        expect(formResult.initial).toEqual({ providers: ["Claude Code"], models: ["claude-opus-5"] });
        expect(formResult.afterModelClick).toEqual(["claude-fable-5"]);
        expect(formResult.afterCodexPick).toEqual({ providers: ["Codex"], models: ["gpt-6.1-terra"], route: "codex/aileron:gpt-6.1-terra" });
        expect(formResult.afterSwitchBack).toEqual({ providers: ["Claude Code"], models: ["claude-fable-5"] });

        const agentResult = await evalOn("/agent", `(() => {
            const highlighted = (root, sel) => [...root.querySelectorAll(sel)].filter(el => el.hasAttribute('aria-current') || el.getAttribute('aria-selected') === 'true').map(el => el.getAttribute('title'));
            const visiblePanel = () => [...document.querySelectorAll('[data-model-provider-panel]')].find(p => !p.hidden);
            const initial = highlighted(visiblePanel(), '[data-picker-model-tab]');
            visiblePanel().querySelector('[data-picker-model-tab][title="claude-fable-5"]').click();
            const afterClick = highlighted(visiblePanel(), '[data-picker-model-tab]');
            return { initial, afterClick };
        })()`);
        expect(agentResult.initial).toEqual(["claude-opus-5"]);
        expect(agentResult.afterClick).toEqual(["claude-fable-5"]);
    } finally { ws?.close(); if (tab) await fetch(`${CDP}/json/close/${tab.id}`); server.stop(true); }
}, 20000);
