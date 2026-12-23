// FUNCTIONAL test in a disposable headless Chrome against an isolated test Hyper (test DB, no sign-in):
// verifies universal flicker-free #main partial navigation across every Hyper surface:
// - #dock-panel agent switch (/agent/a -> /agent/b) with preserved sidebar DOM identity & scrollTop
// - #dock page switch (/agent/b -> /plugins -> /settings)
// - #main plugin detail tabs (/plugins -> /plugins/:name -> Settings -> Functions -> Overview -> <- Plugins)
// - #main query-param switch (?tab=installed, ?workspace=beta) and #main scrollTop reset
// - history.back() / history.forward() across tabs and pages
// - opt-out & excluded links (target="_blank", #hash, download, data-no-partial, hx-boost="false", hx-post/hx-get)
// Asserts DOC_RELOADS === 0, LOAD_EVENTS === 0, preserved #dock & #dock-panel identity, and 0 console errors.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import { hasTestChrome, requireHeadlessChrome, type HeadlessChrome } from "../../test/chrome/headless";

let chrome: HeadlessChrome | undefined;
let server: ReturnType<typeof Bun.serve> | undefined;
let ctx: any;
const ids: string[] = [];
let pluginName = "";
let pluginLabel = "";

beforeAll(async () => {
    if (!hasTestChrome()) return;
    chrome = await requireHeadlessChrome();
    ctx = await mkTestCtx();
    await ctx.fns.procs.http.loadRoutes({});
    (ctx.state.procs as any).stylesBootRebuild = true;
    for (const title of ["Nav Alpha", "Nav Beta", "Nav Gamma", "Nav Delta", "Nav Epsilon", "Nav Zeta"]) {
        ids.push((await ctx.fns.agent.start({ model: "mock:test", title })).id);
    }
    // Pin /plugins in #dock so we exercise a #dock page link directly.
    await ctx.fns.dock.pin({ kind: "page", target: "/plugins" });

    // Pick a real mounted module for /plugins/:name tab testing.
    const mounted = ctx.fns.procs.modules.list({});
    const chosen = mounted.find((m: any) => m.plugin && m.fns?.length) ?? mounted[0];
    pluginName = chosen.name;
    pluginLabel = chosen.label;

    // Register a lightweight fixture page for query-param switching, scroll reset, and opt-out link checks.
    ctx.state.procs.http.routes["/_nav_fixture"] = {
        GET: (_rctx: any, _session: any, opts: { req: Request }) => {
            const ws = new URL(opts.req.url).searchParams.get("workspace") ?? "alpha";
            return {
                title: `Workspace ${ws}`,
                main: `<div data-nav-fixture data-workspace="${Bun.escapeHTML(ws)}" class="p-6">
  <h1 id="fixture-top">Workspace ${Bun.escapeHTML(ws)}</h1>
  <nav aria-label="Workspace pills" class="flex gap-3 my-4">
    <a id="ws-alpha" href="/_nav_fixture?workspace=alpha"${ws === "alpha" ? ' aria-current="page"' : ""}>Alpha</a>
    <a id="ws-beta" href="/_nav_fixture?workspace=beta"${ws === "beta" ? ' aria-current="page"' : ""}>Beta</a>
    <a id="ws-rel" href="?workspace=gamma"${ws === "gamma" ? ' aria-current="page"' : ""}>Gamma</a>
  </nav>
  <div id="hx-slot">slot-initial</div>
  <div class="flex gap-3 my-4">
    <a id="link-ext" href="https://example.com" target="_blank" rel="noopener">External</a>
    <a id="link-hash" href="#fixture-section">Jump</a>
    <a id="link-dl" href="/_nav_fixture?workspace=dl" download="fixture.txt">Download</a>
    <a id="link-optout" href="/settings" data-no-partial>Opt-out</a>
    <a id="link-noboost" href="/settings" hx-boost="false">No-boost</a>
    <a id="link-hxget" href="/_nav_fixture?workspace=ignored" hx-get="/_nav_hx_slot" hx-target="#hx-slot" hx-swap="innerHTML">HTMX GET</a>
    <a id="link-hxpost" href="/_nav_fixture?workspace=ignored" hx-post="/_nav_hx_slot" hx-target="#hx-slot" hx-swap="innerHTML">HTMX POST</a>
  </div>
  <div style="height: 1600px"></div>
  <section id="fixture-section">Bottom section</section>
</div>`,
            };
        },
    };
    ctx.state.procs.http.routes["/_nav_hx_slot"] = {
        GET: () => new Response("slot-from-hx-get", { headers: { "content-type": "text/html; charset=utf-8" } }),
        POST: () => new Response("slot-from-hx-post", { headers: { "content-type": "text/html; charset=utf-8" } }),
    };

    server = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 60, fetch: (req, srv) => ctx.fns.procs.http.handle({ req, server: srv }) });
}, 60_000);

afterAll(async () => {
    server?.stop(true);
    await chrome?.stop();
});

async function openTab(url: string) {
    const tab: any = await (await fetch(`${chrome!.url}/json/new?${encodeURIComponent(url)}`, { method: "PUT" })).json();
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
    let id = 0;
    const pending = new Map<number, (v: any) => void>();
    const events: Array<{ method: string; params?: any }> = [];
    ws.onmessage = e => {
        const m = JSON.parse(String(e.data));
        if (m.id) pending.get(m.id)?.(m);
        else if (m.method) events.push({ method: m.method, params: m.params });
    };
    const send = (method: string, params: Record<string, unknown> = {}) => new Promise<any>(ok => {
        pending.set(++id, m => ok(m.result));
        ws.send(JSON.stringify({ id, method, params }));
    });
    await send("Page.enable");
    await send("Network.enable");
    await send("Runtime.enable");
    const evaluate = async (expression: string) =>
        (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }))?.result?.value;
    const close = async () => { ws.close(); await fetch(`${chrome!.url}/json/close/${tab.id}`).catch(() => null); };
    return { evaluate, events, close };
}

test.skipIf(!hasTestChrome())("all navigation surfaces swap #main without document reloads, preserve shell, support history, and leave opt-outs untouched", async () => {
    const [alpha, beta] = ids as [string, string];
    const tab = await openTab(`http://127.0.0.1:${server!.port}/agent/${alpha}`);

    const waitFor = async <T>(fn: () => Promise<T>, check: (v: T) => boolean) => {
        let last: T;
        for (let i = 0; i < 120; i++) {
            last = await fn();
            if (check(last)) return last;
            await Bun.sleep(50);
        }
        return last!;
    };

    const snap = () => tab.evaluate(`(() => {
        const scroller = document.querySelector('#dock-panel .w-pane-body');
        const main = document.getElementById('main');
        return {
            href: location.pathname + location.search + location.hash,
            path: location.pathname,
            search: location.search,
            hash: location.hash,
            title: document.title,
            chatAgent: document.getElementById('chat-panel')?.dataset?.agentId ?? null,
            bodyAgent: document.body.dataset.agentId ?? null,
            dockCurrent: [...document.querySelectorAll('#dock-panel [aria-current="page"]')].map(el => el.getAttribute('data-nav-id')),
            mainCurrent: [...document.querySelectorAll('#main [aria-current="page"]')].map(el => el.getAttribute('href')),
            pluginPanel: document.querySelector('#main [id^="plugin-panel-"]')?.id ?? null,
            workspace: document.querySelector('#main [data-nav-fixture]')?.getAttribute('data-workspace') ?? null,
            hxSlot: document.getElementById('hx-slot')?.textContent ?? null,
            mainScrollTop: main?.scrollTop ?? -1,
            docAlive: window.__univNavDoc === 'alive',
            dockAlive: document.getElementById('dock')?.__univNavNode === 'dock',
            panelAlive: document.getElementById('dock-panel')?.__univNavNode === 'panel',
            scrollerAlive: scroller?.__univNavNode === 'scroller',
            panelScrollTop: scroller?.scrollTop ?? -1,
        };
    })()`);

    try {
        await waitFor(
            () => tab.evaluate(`document.readyState === 'complete' && !!document.querySelector('#dock-panel a[data-nav-id="agent:${beta}"]') && !!document.querySelector('#dock-panel a[aria-current="page"][data-nav-id="agent:${alpha}"]') && !!document.querySelector('#dock a[href="/plugins"]')`),
            Boolean,
        );

        const initialPanelScroll = await tab.evaluate(`(() => {
            window.__univNavDoc = 'alive';
            document.getElementById('dock').__univNavNode = 'dock';
            document.getElementById('dock-panel').__univNavNode = 'panel';
            const style = document.createElement('style');
            style.textContent = '#dock-panel .w-pane-body { max-height: 90px !important; }';
            document.head.appendChild(style);
            const scroller = document.querySelector('#dock-panel .w-pane-body');
            scroller.__univNavNode = 'scroller';
            scroller.scrollTop = 44;
            return scroller.scrollTop;
        })()`);
        expect(initialPanelScroll).toBeGreaterThan(0);

        // Reset captured events after initial load; everything below must cause 0 reloads and 0 console errors.
        tab.events.length = 0;

        // 1. #dock-panel agent switch (/agent/alpha -> /agent/beta)
        await tab.evaluate(`document.querySelector('#dock-panel a[data-nav-id="agent:${beta}"]')?.click(), 1`);
        const sBeta = await waitFor(snap, s => s.path === `/agent/${beta}` && s.chatAgent === beta && s.dockCurrent.includes(`agent:${beta}`));
        expect(sBeta.bodyAgent).toBe(beta);
        expect(sBeta.title).toContain("Nav Beta");
        expect(sBeta.docAlive && sBeta.dockAlive && sBeta.panelAlive && sBeta.scrollerAlive).toBe(true);
        expect(sBeta.panelScrollTop).toBe(initialPanelScroll);

        // 2. #dock page switch (/agent/beta -> /plugins) + verify stale bodyAgent is cleared
        await tab.evaluate(`document.querySelector('#dock a[href="/plugins"]')?.click(), 1`);
        const sPlugins = await waitFor(snap, s => s.path === "/plugins" && s.title.includes("Plugins") && s.dockCurrent.length === 0);
        expect(sPlugins.bodyAgent).toBeNull();
        expect(sPlugins.docAlive && sPlugins.dockAlive && sPlugins.panelAlive && sPlugins.scrollerAlive).toBe(true);
        expect(sPlugins.panelScrollTop).toBe(initialPanelScroll);

        // 3. #dock popover page switch (/plugins -> /settings)
        await tab.evaluate(`document.querySelector('#dock a[href="/settings"]')?.click(), 1`);
        const sSettings = await waitFor(snap, s => s.path === "/settings" && s.title.toLowerCase().includes("settings"));
        expect(sSettings.docAlive && sSettings.dockAlive && sSettings.panelAlive).toBe(true);

        // Return to /plugins via #dock
        await tab.evaluate(`document.querySelector('#dock a[href="/plugins"]')?.click(), 1`);
        await waitFor(snap, s => s.path === "/plugins" && s.title.includes("Plugins"));

        // 4. #main plugin tabs: /plugins -> /plugins?tab=installed -> /plugins/:name -> Settings -> Functions -> Overview -> <- Plugins
        await tab.evaluate(`document.querySelector('#main a[href="/plugins?tab=installed"]')?.click(), 1`);
        const sInstalled = await waitFor(snap, s => s.path === "/plugins" && s.search === "?tab=installed");
        expect(sInstalled.mainCurrent).toContain("/plugins?tab=installed");
        expect(sInstalled.docAlive && sInstalled.dockAlive && sInstalled.panelAlive).toBe(true);

        // Open plugin detail page (via card link if visible, else navigate directly to mounted plugin)
        const clickedCard = await tab.evaluate(`(() => {
            const a = document.querySelector('#main a[href="/plugins/${encodeURIComponent(pluginName)}"]');
            if (!a) return false;
            a.click();
            return true;
        })()`);
        if (!clickedCard) {
            await tab.evaluate(`window.__navGo('/plugins/${encodeURIComponent(pluginName)}'), 1`);
        }
        const sPluginOverview = await waitFor(snap, s => s.path === `/plugins/${pluginName}` && s.pluginPanel === "plugin-panel-overview");
        expect(sPluginOverview.title).toContain(pluginLabel);
        expect(sPluginOverview.mainCurrent).toContain(`/plugins/${pluginName}?tab=overview`);

        // Click Settings tab inside #main
        await tab.evaluate(`document.querySelector('#main a[href="/plugins/${encodeURIComponent(pluginName)}?tab=settings"]')?.click(), 1`);
        const sPluginSettings = await waitFor(snap, s => s.search === "?tab=settings" && s.pluginPanel === "plugin-panel-settings");
        expect(sPluginSettings.mainCurrent).toContain(`/plugins/${pluginName}?tab=settings`);
        expect(sPluginSettings.docAlive && sPluginSettings.dockAlive && sPluginSettings.panelAlive).toBe(true);

        // Click Functions tab inside #main
        await tab.evaluate(`document.querySelector('#main a[href="/plugins/${encodeURIComponent(pluginName)}?tab=functions"]')?.click(), 1`);
        const sPluginFunctions = await waitFor(snap, s => s.search === "?tab=functions" && s.pluginPanel === "plugin-panel-functions");
        expect(sPluginFunctions.mainCurrent).toContain(`/plugins/${pluginName}?tab=functions`);

        // Click Overview tab inside #main
        await tab.evaluate(`document.querySelector('#main a[href="/plugins/${encodeURIComponent(pluginName)}?tab=overview"]')?.click(), 1`);
        const sPluginOverview2 = await waitFor(snap, s => s.search === "?tab=overview" && s.pluginPanel === "plugin-panel-overview");
        expect(sPluginOverview2.mainCurrent).toContain(`/plugins/${pluginName}?tab=overview`);

        // 5. history.back() and history.forward() across tabs
        await tab.evaluate("history.back(), 1");
        const sBackFunctions = await waitFor(snap, s => s.search === "?tab=functions" && s.pluginPanel === "plugin-panel-functions");
        expect(sBackFunctions.docAlive && sBackFunctions.dockAlive && sBackFunctions.panelAlive).toBe(true);

        await tab.evaluate("history.back(), 1");
        const sBackSettings = await waitFor(snap, s => s.search === "?tab=settings" && s.pluginPanel === "plugin-panel-settings");
        expect(sBackSettings.docAlive && sBackSettings.dockAlive && sBackSettings.panelAlive).toBe(true);

        await tab.evaluate("history.forward(), 1");
        const sFwdFunctions = await waitFor(snap, s => s.search === "?tab=functions" && s.pluginPanel === "plugin-panel-functions");
        expect(sFwdFunctions.docAlive && sFwdFunctions.dockAlive && sFwdFunctions.panelAlive).toBe(true);

        // Click <- Plugins breadcrumb inside #main
        await tab.evaluate(`document.querySelector('#main a[href="/plugins"]')?.click(), 1`);
        const sBackPlugins = await waitFor(snap, s => s.path === "/plugins" && s.search === "");
        expect(sBackPlugins.title).toContain("Plugins");
        expect(sBackPlugins.docAlive && sBackPlugins.dockAlive && sBackPlugins.panelAlive).toBe(true);

        // 6. Query-param switch (?workspace=alpha -> ?workspace=beta -> relative ?workspace=gamma) + #main scroll reset
        await tab.evaluate(`window.__navGo('/_nav_fixture?workspace=alpha'), 1`);
        await waitFor(snap, s => s.path === "/_nav_fixture" && s.workspace === "alpha");
        const scrolledMain = await tab.evaluate(`(() => { const m = document.getElementById('main'); m.scrollTop = 320; return m.scrollTop; })()`);
        expect(scrolledMain).toBeGreaterThan(0);

        await tab.evaluate(`document.getElementById('ws-beta')?.click(), 1`);
        const sWsBeta = await waitFor(snap, s => s.workspace === "beta" && s.search === "?workspace=beta" && s.title.includes("Workspace beta"));
        expect(sWsBeta.title).toContain("Workspace beta");
        expect(sWsBeta.mainScrollTop).toBe(0);

        await tab.evaluate(`document.getElementById('ws-rel')?.click(), 1`);
        const sWsGamma = await waitFor(snap, s => s.workspace === "gamma" && s.search === "?workspace=gamma" && s.title.includes("Workspace gamma"));
        expect(sWsGamma.title).toContain("Workspace gamma");

        // 7. Opt-outs and own HTMX actions remain untouched
        // 7a. Same-page hash link does NOT swap #main and updates location.hash natively
        await tab.evaluate(`document.getElementById('link-hash')?.click(), 1`);
        const sHash = await waitFor(snap, s => s.hash === "#fixture-section");
        expect(sHash.workspace).toBe("gamma");
        expect(sHash.docAlive).toBe(true);

        // 7b. hx-get and hx-post links use their own target (#hx-slot), never hijacked into #main
        await tab.evaluate(`document.getElementById('link-hxget')?.click(), 1`);
        const sHxGet = await waitFor(snap, s => s.hxSlot === "slot-from-hx-get");
        expect(sHxGet.workspace).toBe("gamma");

        await tab.evaluate(`document.getElementById('link-hxpost')?.click(), 1`);
        const sHxPost = await waitFor(snap, s => s.hxSlot === "slot-from-hx-post");
        expect(sHxPost.workspace).toBe("gamma");

        // 7c. target="_blank", download, data-no-partial, hx-boost="false" are NOT prevented by universal nav
        const prevented = await tab.evaluate(`(() => {
            const check = id => {
                const el = document.getElementById(id);
                let preventedByNav = false;
                const probe = e => { preventedByNav = e.defaultPrevented; e.preventDefault(); };
                window.addEventListener('click', probe, false);
                // Dispatch a real bubbling cancelable MouseEvent after installing a probe listener:
                // universal nav registered earlier on window, so if it intercepted, defaultPrevented is already true.
                const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
                el.dispatchEvent(ev);
                window.removeEventListener('click', probe, false);
                return preventedByNav;
            };
            return {
                ext: check('link-ext'),
                dl: check('link-dl'),
                optout: check('link-optout'),
                noboost: check('link-noboost'),
            };
        })()`);
        expect(prevented).toEqual({ ext: false, dl: false, optout: false, noboost: false });

        // 8. Assert zero full-document reloads, zero load events, and zero console errors across the entire flow!
        const docReloads = tab.events.filter(
            e => e.method === "Page.frameNavigated"
                || (e.method === "Network.requestWillBeSent" && e.params?.type === "Document"),
        );
        const loadEvents = tab.events.filter(e => e.method === "Page.loadEventFired");
        const consoleErrors = tab.events.filter(
            e => (e.method === "Runtime.consoleAPICalled" && e.params?.type === "error")
                || e.method === "Runtime.exceptionThrown",
        );
        expect(docReloads).toEqual([]);
        expect(loadEvents).toEqual([]);
        expect(consoleErrors).toEqual([]);
    } finally {
        await tab.close();
    }
}, 60_000);
