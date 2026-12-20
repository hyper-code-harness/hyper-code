// FUNCTIONAL test in a disposable headless Chrome against an isolated test Hyper (test DB, no sign-in):
// clicking another agent in the left sidebar (#dock-panel) or a pinned agent in #dock must swap #main in
// place instead of doing a full document reload, keeping #dock, #dock-panel, and the panel's scrollTop intact
// while updating the URL, title, #chat-panel, and aria-current row.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import { hasTestChrome, requireHeadlessChrome, type HeadlessChrome } from "../../test/chrome/headless";

let chrome: HeadlessChrome | undefined;
let server: ReturnType<typeof Bun.serve> | undefined;
let ctx: any;
const ids: string[] = [];

beforeAll(async () => {
    if (!hasTestChrome()) return;
    chrome = await requireHeadlessChrome();
    ctx = await mkTestCtx();
    await ctx.fns.procs.http.loadRoutes({});
    (ctx.state.procs as any).stylesBootRebuild = true;
    for (const title of ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"]) {
        ids.push((await ctx.fns.agent.start({ model: "mock:test", title })).id);
    }
    await ctx.fns.dock.pin({ kind: "agent", target: ids[2]! });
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

test.skipIf(!hasTestChrome())("switching agents from #dock-panel and #dock swaps #main in place without reload and preserves rail scroll", async () => {
    const [alpha, beta, gamma] = ids as [string, string, string];
    const tab = await openTab(`http://127.0.0.1:${server!.port}/agent/${alpha}`);

    const waitFor = async <T>(fn: () => Promise<T>, check: (v: T) => boolean) => {
        let last: T;
        for (let i = 0; i < 100; i++) {
            last = await fn();
            if (check(last)) return last;
            await Bun.sleep(50);
        }
        return last!;
    };

    const snapshot = () => tab.evaluate(`(() => {
        const scroller = document.querySelector('#dock-panel .w-pane-body');
        return {
            path: location.pathname,
            title: document.title,
            chatAgent: document.getElementById('chat-panel')?.dataset?.agentId ?? null,
            bodyAgent: document.body.dataset.agentId ?? null,
            current: [...document.querySelectorAll('#dock-panel [aria-current="page"]')].map(el => el.getAttribute('data-nav-id')),
            docAlive: window.__railSwitchDocMarker === 'alive',
            dockAlive: document.getElementById('dock')?.__railSwitchNode === 'dock',
            panelAlive: document.getElementById('dock-panel')?.__railSwitchNode === 'panel',
            scrollerAlive: scroller?.__railSwitchNode === 'scroller',
            scrollTop: scroller?.scrollTop ?? -1,
            rowCount: document.querySelectorAll('#dock-panel a[data-nav-row]').length,
        };
    })()`);

    try {
        await waitFor(
            () => tab.evaluate(`document.readyState === 'complete' && !!document.querySelector('#dock-panel a[data-nav-id="agent:${beta}"]') && !!document.querySelector('#dock-panel a[aria-current="page"][data-nav-id="agent:${alpha}"]')`),
            Boolean,
        );

        const initialScroll = await tab.evaluate(`(() => {
            window.__railSwitchDocMarker = 'alive';
            document.getElementById('dock').__railSwitchNode = 'dock';
            document.getElementById('dock-panel').__railSwitchNode = 'panel';
            const style = document.createElement('style');
            style.textContent = '#dock-panel .w-pane-body { max-height: 90px !important; }';
            document.head.appendChild(style);
            const scroller = document.querySelector('#dock-panel .w-pane-body');
            scroller.__railSwitchNode = 'scroller';
            scroller.scrollTop = 48;
            return scroller.scrollTop;
        })()`);
        expect(initialScroll).toBeGreaterThan(0);

        // Clear initial load events; none of the agent switches below may fire a full document navigation.
        tab.events.length = 0;

        // 1. Click Beta in #dock-panel
        await tab.evaluate(`document.querySelector('#dock-panel a[data-nav-id="agent:${beta}"]')?.click(), 1`);
        const afterBeta = await waitFor(
            snapshot,
            s => s.path === `/agent/${beta}` && s.chatAgent === beta && s.current.includes(`agent:${beta}`),
        );
        expect(afterBeta.path).toBe(`/agent/${beta}`);
        expect(afterBeta.chatAgent).toBe(beta);
        expect(afterBeta.bodyAgent).toBe(beta);
        expect(afterBeta.title).toContain("Beta");
        expect(afterBeta.current).toEqual([`agent:${beta}`]);
        expect(afterBeta.docAlive).toBe(true);
        expect(afterBeta.dockAlive).toBe(true);
        expect(afterBeta.panelAlive).toBe(true);
        expect(afterBeta.scrollerAlive).toBe(true);
        expect(afterBeta.scrollTop).toBe(initialScroll);

        // 2. Click Alpha back in #dock-panel
        await tab.evaluate(`document.querySelector('#dock-panel a[data-nav-id="agent:${alpha}"]')?.click(), 1`);
        const afterAlpha = await waitFor(
            snapshot,
            s => s.path === `/agent/${alpha}` && s.chatAgent === alpha && s.current.includes(`agent:${alpha}`),
        );
        expect(afterAlpha.chatAgent).toBe(alpha);
        expect(afterAlpha.title).toContain("Alpha");
        expect(afterAlpha.current).toEqual([`agent:${alpha}`]);
        expect(afterAlpha.docAlive).toBe(true);
        expect(afterAlpha.dockAlive).toBe(true);
        expect(afterAlpha.panelAlive).toBe(true);
        expect(afterAlpha.scrollerAlive).toBe(true);
        expect(afterAlpha.scrollTop).toBe(initialScroll);

        // 3. Click pinned Gamma in #dock
        await tab.evaluate(`document.querySelector('#dock a[href="/agent/${gamma}"]')?.click(), 1`);
        const afterGamma = await waitFor(
            snapshot,
            s => s.path === `/agent/${gamma}` && s.chatAgent === gamma && s.current.includes(`agent:${gamma}`),
        );
        expect(afterGamma.chatAgent).toBe(gamma);
        expect(afterGamma.title).toContain("Gamma");
        expect(afterGamma.current).toEqual([`agent:${gamma}`]);
        expect(afterGamma.docAlive).toBe(true);
        expect(afterGamma.dockAlive).toBe(true);
        expect(afterGamma.panelAlive).toBe(true);
        expect(afterGamma.scrollerAlive).toBe(true);
        expect(afterGamma.scrollTop).toBe(initialScroll);

        // 4. Browser Back restores Alpha cleanly in place
        await tab.evaluate("history.back(), 1");
        const afterBack = await waitFor(
            snapshot,
            s => s.path === `/agent/${alpha}` && s.chatAgent === alpha && s.current.includes(`agent:${alpha}`),
        );
        expect(afterBack.chatAgent).toBe(alpha);
        expect(afterBack.docAlive).toBe(true);
        expect(afterBack.dockAlive).toBe(true);
        expect(afterBack.scrollerAlive).toBe(true);
        expect(afterBack.scrollTop).toBe(initialScroll);

        // Assert zero full-page document navigations occurred across all switches.
        const fullReloads = tab.events.filter(
            e => e.method === "Page.frameNavigated"
                || e.method === "Page.loadEventFired"
                || (e.method === "Network.requestWillBeSent" && e.params?.type === "Document"),
        );
        expect(fullReloads).toEqual([]);
    } finally {
        await tab.close();
    }
}, 60_000);
