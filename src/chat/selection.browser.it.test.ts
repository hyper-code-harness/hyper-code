// FUNCTIONAL test in a real (headless) Chrome: selecting text in an agent reply shows the selection toolbar,
// and its Quote button puts the selected text into the message box as a quote. Skipped without Chrome.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testCtx } from "../$test";
import { testChrome, newTab } from "../../test/chrome/headless";

const CDP = (await testChrome()) ?? "";
const root = await realpath(await mkdtemp(join(tmpdir(), "chat-selection-")));
const ctx: any = await testCtx({ env: { HYPER_HOME: join(root, "home") } });
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
    await ctx.fns.procs.migrate.up({});
    await ctx.fns.procs.http.loadRoutes({});
    (ctx.state.procs as any).stylesBootRebuild = true;
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 60, fetch: (req, srv) => ctx.fns.procs.http.handle({ req, server: srv }) });
});
afterAll(async () => { server?.stop(true); await rm(root, { recursive: true, force: true }); });

async function open(path: string) {
    const tab: any = await newTab(CDP, `http://127.0.0.1:${server.port}${path}`);
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
    let n = 0;
    const pending = new Map<number, (v: any) => void>();
    ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); pending.get(m.id)?.(m); };
    const send = (method: string, params: Record<string, unknown> = {}) => new Promise<any>((ok) => { pending.set(++n, ok); ws.send(JSON.stringify({ id: n, method, params })); });
    const evaluate = async (expression: string) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
    const until = async (expression: string) => { let now: any = null; for (let i = 0; i < 100; i++) { now = await evaluate(expression); if (now) break; await Bun.sleep(50); } return now; };
    await send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
    return { evaluate, until, close: async () => { ws.close(); await tab.close(); } };
}

test.skipIf(!CDP)("selecting words in an agent reply shows the toolbar; Quote puts them into the message box", async () => {
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    const row = await ctx.fns.session.appendMessage({ id: agent.id, message: { role: "assistant", content: "Alpha beta gamma." } });
    await ctx.fns.session.appendAssistantEvent({ id: agent.id, payload: { text: "Alpha beta gamma.", html: "<p>Alpha beta gamma.</p>", messageIdx: row.idx } });
    await ctx.fns.session.syncAgentState({ agent });
    const page = await open(`/agent/${agent.id}`);
    try {
        const reply = `document.querySelector('#m-${row.idx} .w-msg-body p')`;
        expect(await page.until(`!!(window.htmx && document.querySelector('[data-chat-selection]') && ${reply})`)).toBe(true);
        expect(await page.evaluate(`document.querySelector('[data-chat-selection]').hidden`)).toBe(true);
        // Select "beta gamma" and release the mouse inside the messages list, as a person does.
        await page.evaluate(`(() => { const p = ${reply}; const t = p.firstChild; const r = document.createRange(); r.setStart(t, 6); r.setEnd(t, 16);
            const s = getSelection(); s.removeAllRanges(); s.addRange(r); p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); })()`);
        expect(await page.until(`!document.querySelector('[data-chat-selection]').hidden`)).toBe(true);
        expect(await page.evaluate(`document.querySelector('[data-chat-selection] [name=text]').value`)).toBe("beta gamma");
        expect(await page.evaluate(`document.querySelector('[data-chat-selection] [name=messageIdx]').value`)).toBe(String(row.idx));
        await page.evaluate(`document.querySelector('[data-chat-selection] [data-action="selection-quote"]').click()`);
        expect(await page.until(`document.querySelector('#chat-panel #input').value === '> beta gamma\\n\\n'`)).toBe(true);
        expect(await page.until(`document.querySelector('[data-chat-selection]').hidden`)).toBe(true);
    } finally {
        await page.close();
    }
});
