// FUNCTIONAL test in a disposable headless Chrome against an isolated test Hyper (test DB, no sign-in):
// the global menu opens pages by swapping #main; Back and Forward must then restore BOTH the address and
// the page in #main. A bare history.pushState entry (b5d0cc21) changed the address on Back and left the
// old page on screen, because htmx restores only the entries it pushed itself.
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
    for (const title of ["History start", "History first", "History second"]) ids.push((await ctx.fns.agent.start({ model: "mock:test", title })).id);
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
    ws.onmessage = e => { const m = JSON.parse(String(e.data)); pending.get(m.id)?.(m); };
    const evaluate = (expression: string) => new Promise<any>(ok => {
        pending.set(++id, m => ok(m.result?.result?.value));
        ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
    });
    const close = async () => { ws.close(); await fetch(`${chrome!.url}/json/close/${tab.id}`).catch(() => null); };
    return { evaluate, close };
}

const state = `(() => ({ url: location.pathname, main: (document.getElementById('main')?.innerHTML ?? '') }))()`;

test.skipIf(!hasTestChrome())("menu → two pages → Back → Back → Forward → Forward: the address and #main agree at every step", async () => {
    const [start, first, second] = ids;
    if (start === undefined || first === undefined || second === undefined) throw new Error("beforeAll created fewer than 3 agents");
    const tab = await openTab(`http://127.0.0.1:${server!.port}/agent/${start}`);
    const until = async (want: string) => {
        for (let i = 0; i < 100; i++) {
            const s = await tab.evaluate(state);
            if (s?.url === `/agent/${want}` && s.main.includes(`/agent/${want}`) && !ids.filter(x => x !== want).some(x => s.main.includes(`data-agent-id="${x}"`))) return s;
            await Bun.sleep(100);
        }
        return await tab.evaluate(state);
    };
    const shows = async (want: string) => {
        const s = await until(want);
        expect(s.url).toBe(`/agent/${want}`);
        expect(s.main).toContain(want);
        for (const other of ids.filter(x => x !== want)) expect(s.main.includes(`/agent/${other}/`)).toBe(false);
    };
    try {
        await shows(start);
        expect(await tab.evaluate("typeof window.__navGo")).toBe("function");
        await tab.evaluate(`window.__navGo('/agent/${first}'), 1`);
        await shows(first);
        await tab.evaluate(`window.__navGo('/agent/${second}'), 1`);
        await shows(second);
        await tab.evaluate("history.back(), 1");
        await shows(first);
        await tab.evaluate("history.back(), 1");
        await shows(start);
        await tab.evaluate("history.forward(), 1");
        await shows(first);
        await tab.evaluate("history.forward(), 1");
        await shows(second);
    } finally { await tab.close(); }
}, 60_000);
