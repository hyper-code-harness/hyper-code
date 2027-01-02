// FUNCTIONAL test in a real (headless) Chrome: pinned chats in the global menu are moved by Alt+↓ and by dragging,
// the order is saved and survives a reload. Skipped without Chrome.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testCtx } from "../$test";
import { testChrome, newTab } from "../../test/chrome/headless";

const CDP = (await testChrome()) ?? "";
const root = await realpath(await mkdtemp(join(tmpdir(), "nav-pin-order-")));
const ctx: any = await testCtx({ env: { HYPER_HOME: join(root, "home") } });
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
    await ctx.fns.procs.migrate.up({});
    await ctx.fns.procs.http.loadRoutes({});
    (ctx.state.procs as any).stylesBootRebuild = true;
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 60, fetch: (req, srv) => ctx.fns.procs.http.handle({ req, server: srv }) });
});
afterAll(async () => { server?.stop(true); await rm(root, { recursive: true, force: true }); });

test.skipIf(!CDP)("pinned chats: Alt+↓ and drag change the order, and it is kept", async () => {
    const ids: string[] = [];
    for (const title of ["one", "two", "three"]) {
        const a = await ctx.fns.agent.start({ model: "mock:test", title });
        await ctx.fns.auth.setPinned({ agentId: a.id, pinned: true });
        ids.push(a.id);
        await Bun.sleep(2);
    }
    const [one, two, three] = ids as [string, string, string];
    const tab: any = await newTab(CDP, `http://127.0.0.1:${server.port}/agent/${one}`);
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
    let n = 0;
    const pending = new Map<number, (v: any) => void>();
    ws.onmessage = e => { const m = JSON.parse(String(e.data)); pending.get(m.id)?.(m); };
    const send = (method: string, params: Record<string, unknown> = {}) => new Promise<any>(ok => { pending.set(++n, ok); ws.send(JSON.stringify({ id: n, method, params })); });
    const evaluate = async (expression: string) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
    const until = async (expression: string) => { let now: any = null; for (let i = 0; i < 100; i++) { now = await evaluate(expression); if (now) break; await Bun.sleep(50); } return now; };
    const shown = `[...document.querySelectorAll('#nav-results [data-nav-sort]')].map(r => r.dataset.navSort).join(',')`;
    const saved = async (want: string[]) => { let now: string[] = []; for (let i = 0; i < 60; i++) { now = [...await ctx.fns.auth.pinnedIds({})] as string[]; if (now.join() === want.join()) break; await Bun.sleep(50); } return now; };
    try {
        await send("Emulation.setFocusEmulationEnabled", { enabled: true });
        await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
        expect(await until("!!(window.htmx && window.__navOpen && window.hyperCommands?.['menu.pinDown'])")).toBe(true);
        await evaluate("window.__navOpen(); true");
        expect(await until(`${shown} === '${ids.join(",")}'`)).toBe(true);

        // Keyboard: select the first pinned row, Alt+↓ moves it one down.
        for (let i = 0; i < 20 && await evaluate(`document.querySelector('#nav-results [aria-selected]')?.dataset.navSort ?? ''`) !== one; i++) {
            await send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 });
            await send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 });
        }
        await send("Input.dispatchKeyEvent", { type: "keyDown", modifiers: 1, key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 });
        await send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 1, key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 });
        expect(await saved([two, one, three])).toEqual([two, one, three]);

        // Mouse: the last row is dragged above the first, by real pointer input.
        await Bun.sleep(500);
        const box = async (id: string) => JSON.parse(await evaluate(`JSON.stringify((r => ({ x: r.left + 60, top: r.top, h: r.height }))(document.querySelector('#nav-results [data-nav-sort="${id}"]').getBoundingClientRect()))`));
        const from = await box(three), to = await box(two);
        // Chrome hands the drag to the test (interceptDrags) instead of the OS, which headless has none of.
        await send("Input.setInterceptDrags", { enabled: true });
        const dragData = new Promise<any>(ok => ws.addEventListener("message", e => { const m = JSON.parse(String(e.data)); if (m.method === "Input.dragIntercepted") ok(m.params.data); }));
        const mouse = (type: string, x: number, y: number) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
        const y0 = from.top + from.h / 2, y1 = to.top + 3;
        await mouse("mousePressed", from.x, y0);
        await mouse("mouseMoved", from.x, y0 - 6);
        await mouse("mouseMoved", from.x, y0 - 12);
        const data = await Promise.race([dragData, Bun.sleep(3000).then(() => null)]);
        expect(data).not.toBeNull();
        // A held pointer repeats dragover, as a real one does: the first after the row moved only enters its new target.
        for (const [type, y] of [["dragEnter", y0 - 12], ["dragOver", (y0 + y1) / 2], ["dragOver", y1], ["dragOver", y1], ["dragOver", y1], ["dragOver", y1], ["drop", y1]] as Array<[string, number]>) await send("Input.dispatchDragEvent", { type, x: from.x, y, data });
        await mouse("mouseReleased", from.x, y1);
        expect(await saved([three, two, one])).toEqual([three, two, one]);
        expect(await evaluate("location.pathname")).toBe(`/agent/${one}`); // a drag is not a click

        await send("Page.reload");
        await Bun.sleep(500);
        expect(await until("!!(window.htmx && window.__navOpen)")).toBe(true);
        await evaluate("window.__navOpen(); true");
        expect(await until(`${shown} === '${[three, two, one].join(",")}'`)).toBe(true);
    } finally { ws.close(); await tab.close(); }
});
