// FUNCTIONAL test in a real (headless) Chrome: the alarm beside the chat input. It appears when a wake-up is added,
// opens the wake-ups popup, the form adds one without cron (only the fields of the chosen repeat are shown), Cancel
// asks first — and the alarm follows by itself. Skipped without Chrome. WAKE_SHOTS=<dir> writes screenshots.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import { testChrome } from "../../test/chrome/headless";

const CDP = (await testChrome()) ?? "";
const SHOTS = process.env.WAKE_SHOTS ?? "";
const ctx: any = await mkTestCtx();
let server: ReturnType<typeof Bun.serve>;
const sheets: string[] = [];

beforeAll(async () => {
    await ctx.fns.procs.http.loadRoutes({});
    const style = (ctx.state.procs.styles ?? []).find((s: any) => s.href === "/w/w.css");
    if (CDP && style) { style.key = `${style.key}_it_${process.pid}`; sheets.push(await ctx.fns.procs.styles.build({ abs: style.abs, key: style.key, force: true })); }
    (ctx.state.procs as any).stylesBootRebuild = true;
    ctx.state.registry.agent.wakeWorker = () => {};
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 60, fetch: (req, srv) => ctx.fns.procs.http.handle({ req, server: srv }) });
});
afterAll(async () => {
    server?.stop(true);
    for (const file of sheets.flatMap(s => [s, s.replace(/\.css$/, ".in.css")])) await Bun.file(file).delete().catch(() => undefined);
});

test.skipIf(!CDP)("the alarm appears with a wake-up, opens the list, adds one from the form, cancels after asking", async () => {
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    const tab: any = await (await fetch(`${CDP}/json/new?${encodeURIComponent(`http://127.0.0.1:${server.port}/agent/${agent.id}`)}`, { method: "PUT" })).json();
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
    let n = 0;
    const pending = new Map<number, (v: any) => void>();
    ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); pending.get(m.id)?.(m); };
    const send = (method: string, params: Record<string, unknown> = {}) => new Promise<any>((ok) => { pending.set(++n, ok); ws.send(JSON.stringify({ id: n, method, params })); });
    const evaluate = async (expression: string) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
    const until = async (expression: string, tries = 100) => { let now: any = null; for (let i = 0; i < tries; i++) { now = await evaluate(expression); if (now) break; await Bun.sleep(50); } return now; };
    const mouse = (type: string, x: number, y: number) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", clickCount: type === "mouseMoved" ? 0 : 1 });
    const click = async (selector: string) => {
        const at = await evaluate(`(() => { const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
        await mouse("mouseMoved", at.x, at.y); await mouse("mousePressed", at.x, at.y); await mouse("mouseReleased", at.x, at.y);
    };
    const shot = async (name: string) => { if (!SHOTS) return; const r = await send("Page.captureScreenshot", { format: "png" }); await Bun.write(`${SHOTS}/${name}.png`, Buffer.from(r.result.data, "base64")); };
    const visible = (sel: string) => `(() => { const el = document.querySelector(${JSON.stringify(sel)}); return !!el && el.getClientRects().length > 0; })()`;
    const rows = `[...document.querySelectorAll('#app-popup .w-wake-row .w-wake-what')].map(e => e.textContent)`;
    try {
        await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
        expect(await until(`!!window.__hyperEventsInstalled && !!document.querySelector('#chat-jobs-badge')`)).toBe(true);
        await Bun.sleep(400);
        // Nothing scheduled: a dimmed alarm is there to add one by hand.
        expect(await until(`!!document.querySelector('#chat-jobs-badge [data-idle] .ph-alarm')`)).toBe(true);

        // An agent schedules a wake-up: the alarm with its time shows up in the input by itself.
        await ctx.fns.agent.wake({ id: agent.id, inMs: 40 * 60_000, prompt: "Check the deploy" });
        expect(await until(`!!document.querySelector('#chat-jobs-badge [data-wake]')`)).toBe(true);
        expect(await evaluate(`document.querySelector('#chat-jobs-badge [data-wake]').textContent.trim()`)).toMatch(/^\d\d:\d\d$/);
        await shot("1-alarm");

        await click("#chat-jobs-badge [data-wake]");
        expect(await until(`JSON.stringify(${rows}) === '["Check the deploy"]'`)).toBe(true);
        expect(await until(`/^\\d+m \\d\\ds$/.test(document.querySelector('#app-popup .wake-timer')?.textContent ?? '')`)).toBe(true);
        // Repeat "Once, in…" shows the amount, not the time.
        expect(await evaluate(visible('#app-popup input[name="amount"]'))).toBe(true);
        expect(await evaluate(visible('#app-popup input[name="time"]'))).toBe(false);
        // Controls row shares one control height, aligns vertically, and never truncates the repeat label.
        const layout = await evaluate(`(() => {
            const sels = ['#app-popup select[name="repeat"]', '#app-popup input[name="amount"]', '#app-popup select[name="unit"]', '#app-popup [data-action="add-wake"]'];
            return sels.map(s => {
                const el = document.querySelector(s);
                const r = el.getBoundingClientRect();
                return { s, top: r.top, bottom: r.bottom, height: r.height, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
            });
        })()`);
        for (const item of layout) {
            expect(Math.abs(item.height - layout[0].height)).toBeLessThanOrEqual(1);
            expect(Math.abs(item.top - layout[0].top)).toBeLessThanOrEqual(1);
            expect(Math.abs(item.bottom - layout[0].bottom)).toBeLessThanOrEqual(1);
        }
        expect(layout[0].scrollWidth).toBeLessThanOrEqual(layout[0].clientWidth);

        // Pick "Weekdays at…": the time field appears, the amount hides.
        await evaluate(`(() => { const s = document.querySelector('#app-popup select[name="repeat"]'); s.value = 'weekdays'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        expect(await until(visible('#app-popup input[name="time"]'))).toBe(true);
        expect(await evaluate(visible('#app-popup input[name="amount"]'))).toBe(false);
        await evaluate(`(() => { const f = document.querySelector('#app-popup form.w-wake-form'); f.prompt.value = 'Standup notes'; f.time.value = '09:30'; })()`);
        await shot("2-form");
        await click('#app-popup [data-action="add-wake"]');
        expect(await until(`(${rows}).includes('Standup notes')`)).toBe(true);
        expect(await evaluate(`document.querySelector('#app-popup [role=status]')?.textContent`)).toBe("Added.");
        expect(await evaluate(`[...document.querySelectorAll('#app-popup .w-wake-when')].map(e => e.textContent).some(t => t.startsWith('weekdays at 09:30'))`)).toBe(true);
        await shot("3-added");

        // Cancel asks in the row first; "Cancel it" removes it.
        const first = (await ctx.fns.jobs.wakeups({ agentId: agent.id })).find((w: any) => w.what === "Check the deploy");
        await click(`#app-popup [data-action="cancel"][data-id="${first.id}"]`);
        expect(await until(`!!document.querySelector('#app-popup [data-action="cancel-confirm"][data-id="${first.id}"]')`)).toBe(true);
        await shot("4-ask");
        await click(`#app-popup [data-action="cancel-confirm"][data-id="${first.id}"]`);
        expect(await until(`JSON.stringify(${rows}) === '["Standup notes"]'`)).toBe(true);
        expect((await ctx.fns.jobs.get({ id: first.id })).status).toBe("cancelled");
        // The alarm in the input now shows the weekday schedule (a repeat icon).
        expect(await until(`!!document.querySelector('#chat-jobs-badge [data-wake] .ph-repeat')`)).toBe(true);
        await shot("5-after-cancel");
    } finally {
        ws.close();
        await fetch(`${CDP}/json/close/${tab.id}`).catch(() => undefined);
    }
}, 60_000);
