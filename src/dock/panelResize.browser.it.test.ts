// Real headless Chrome + rendered ui.layout shell and /dock/dock.js.
// Verifies mouse-drag resizing of #dock-panel, min/max & 50vw clamping, pre-paint
// persistence across reloads, double-click and keyboard controls, collapse/expand,
// and survival across #dock-panel HTMX innerHTML refreshes.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import { testChrome } from "../../test/chrome/headless";

const CDP = (await testChrome()) ?? "";
let server: ReturnType<typeof Bun.serve>;
let origin: string;

beforeAll(async () => {
    const ctx = await mkTestCtx();
    const shell = await ctx.fns.ui.layout({ main: '<div id="fixture-main">Main</div>', title: "Resize test" });
    // Instrument right before the first <style> to assert --dock-panel-w is set before first paint.
    const page = shell.replace(
        "<style>",
        `<script>window.beforeCSSWidth = document.documentElement.style.getPropertyValue('--dock-panel-w');</script>\n<style>`,
    );
    const panelHtml = await ctx.fns.dock.panel({});
    const dockHtml = await ctx.fns.dock.render({});
    const routes = ctx.state.procs.http.routes;
    server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: async request => {
            const path = new URL(request.url).pathname;
            if (path === "/") return new Response(page, { headers: { "content-type": "text/html" } });
            if (path === "/dock") return new Response(dockHtml, { headers: { "content-type": "text/html" } });
            if (path === "/dock/panel") return new Response(panelHtml, { headers: { "content-type": "text/html" } });
            if (path === "/procs/events/client.js") {
                return new Response("window.hyperLive = { subscribe() {}, command() {} };", { headers: { "content-type": "application/javascript" } });
            }
            const route = routes[path]?.GET;
            if (route) return route(ctx, null, { req: request });
            if (path.endsWith(".js")) return new Response("", { headers: { "content-type": "application/javascript" } });
            if (path.endsWith(".css")) return new Response("", { headers: { "content-type": "text/css" } });
            return new Response("Not found", { status: 404 });
        },
    });
    origin = `http://127.0.0.1:${server.port}`;
});

afterAll(() => server?.stop(true));

async function waitFor(check: () => Promise<boolean>) {
    for (let attempt = 0; attempt < 400; attempt++) {
        if (await check()) return;
        await Bun.sleep(25);
    }
    throw new Error("Sidebar resize condition did not settle");
}

async function openTab(opts: { width?: number; height?: number; storedWidth?: string | null; storedMode?: string | null; setup?: string } = {}) {
    const target = await (await fetch(`${CDP}/json/new?about:blank`, { method: "PUT" })).json() as { id: string; webSocketDebuggerUrl: string };
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
    ws.onmessage = event => {
        const message = JSON.parse(String(event.data));
        const request = pending.get(message.id);
        if (!request) return;
        clearTimeout(request.timer);
        pending.delete(message.id);
        if (message.error) request.reject(new Error(JSON.stringify(message.error)));
        else request.resolve(message.result);
    };
    const send = (method: string, params: Record<string, unknown> = {}) => new Promise<any>((resolve, reject) => {
        const requestId = ++id;
        const timer = setTimeout(() => { pending.delete(requestId); reject(new Error(`CDP timeout: ${method}`)); }, 5000);
        pending.set(requestId, { resolve, reject, timer });
        ws.send(JSON.stringify({ id: requestId, method, params }));
    });
    const evaluate = async (expression: string) => {
        const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
        if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
        return result.result?.value;
    };
    const dragResizer = async (deltaX: number, steps = 4) => {
        const pt = await evaluate(`(() => {
            const r = document.getElementById('dock-panel-resizer').getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`) as { x: number; y: number };
        await send("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", buttons: 1, clickCount: 1 });
        for (let i = 1; i <= steps; i++) {
            await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x + (deltaX * i) / steps, y: pt.y, button: "left", buttons: 1, clickCount: 0 });
        }
        await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x + deltaX, y: pt.y, button: "left", buttons: 0, clickCount: 1 });
    };
    const doubleClickResizer = async () => {
        const pt = await evaluate(`(() => {
            const r = document.getElementById('dock-panel-resizer').getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`) as { x: number; y: number };
        for (const clickCount of [1, 2]) {
            await send("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", buttons: 1, clickCount });
            await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", buttons: 0, clickCount });
        }
    };
    const pressKey = async (key: string, code = key, keyCode = 0) => {
        await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: keyCode });
        await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode });
    };
    const close = async () => {
        for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error("Tab closed")); }
        pending.clear();
        ws.close();
        await fetch(`${CDP}/json/close/${target.id}`);
    };
    try {
        await send("Page.enable");
        await send("Emulation.setDeviceMetricsOverride", { width: opts.width ?? 1280, height: opts.height ?? 800, deviceScaleFactor: 1, mobile: false });
        const seeds: string[] = [];
        if (opts.storedWidth !== undefined) {
            seeds.push(opts.storedWidth === null
                ? "localStorage.removeItem('hyper-dock-panel-width');"
                : `localStorage.setItem('hyper-dock-panel-width', ${JSON.stringify(opts.storedWidth)});`);
        }
        if (opts.storedMode !== undefined) {
            seeds.push(opts.storedMode === null
                ? "localStorage.removeItem('hyper-dock-mode');"
                : `localStorage.setItem('hyper-dock-mode', ${JSON.stringify(opts.storedMode)});`);
        }
        const seedScript = seeds.length
            ? `if (!sessionStorage.getItem('__resizeSeeded')) { sessionStorage.setItem('__resizeSeeded', '1'); ${seeds.join(" ")} }`
            : "";
        await send("Page.addScriptToEvaluateOnNewDocument", {
            source: `window.resizeErrors = []; addEventListener('error', e => resizeErrors.push(e.message)); ${seedScript} ${opts.setup ?? ""}`,
        });
        await send("Page.navigate", { url: origin });
        await waitFor(() => evaluate("document.readyState === 'complete' && !!window.hyperDockWidth"));
        return { evaluate, send, dragResizer, doubleClickResizer, pressKey, close };
    } catch (error) { await close(); throw error; }
}

const snapshot = `(() => {
    const panel = document.getElementById('dock-panel');
    const handle = document.getElementById('dock-panel-resizer');
    const panelRect = panel.getBoundingClientRect();
    const handleRect = handle.getBoundingClientRect();
    let stored = null;
    try { stored = localStorage.getItem('hyper-dock-panel-width'); } catch (_) {}
    return {
        mode: document.documentElement.dataset.dockMode || 'bar',
        panelWidth: Math.round(panelRect.width),
        panelDisplay: getComputedStyle(panel).display,
        handleDisplay: getComputedStyle(handle).display,
        handleWidth: Math.round(handleRect.width),
        cssVar: document.documentElement.style.getPropertyValue('--dock-panel-w'),
        resizing: document.documentElement.classList.contains('dock-resizing'),
        stored,
        ariaMin: handle.getAttribute('aria-valuemin'),
        ariaMax: handle.getAttribute('aria-valuemax'),
        ariaNow: handle.getAttribute('aria-valuenow'),
    };
})()`;

test.skipIf(!CDP)("pointer drag resizes, clamps min/max, persists across reload, and double-click resets", async () => {
    const tab = await openTab({ width: 1280, height: 800, storedWidth: null, storedMode: "menu" });
    try {
        const initial = await tab.evaluate(snapshot);
        expect(initial).toMatchObject({ mode: "menu", panelWidth: 264, cssVar: "", stored: null, ariaMin: "180", ariaMax: "480", ariaNow: "264" });

        // Drag right by +80px -> 344px.
        await tab.dragResizer(80);
        const widened = await tab.evaluate(snapshot);
        expect(widened.panelWidth).toBe(344);
        expect(widened.cssVar).toBe("344px");
        expect(widened.stored).toBe("344");
        expect(widened.ariaNow).toBe("344");
        expect(widened.resizing).toBe(false);

        // Reload: width restores synchronously before first paint (no layout jump).
        await tab.send("Page.reload");
        await waitFor(() => tab.evaluate("document.readyState === 'complete' && !!window.hyperDockWidth"));
        expect(await tab.evaluate("window.beforeCSSWidth")).toBe("344px");
        const reloaded = await tab.evaluate(snapshot);
        expect(reloaded.panelWidth).toBe(344);
        expect(reloaded.ariaNow).toBe("344");

        // Drag far right -> clamps to max 480px.
        await tab.dragResizer(400);
        expect(await tab.evaluate(snapshot)).toMatchObject({ panelWidth: 480, stored: "480", ariaNow: "480" });

        // Drag far left -> clamps to min 180px.
        await tab.dragResizer(-500);
        expect(await tab.evaluate(snapshot)).toMatchObject({ panelWidth: 180, stored: "180", ariaNow: "180" });

        // Double-click resets to default (16.5rem = 264px) and clears stored override.
        await tab.doubleClickResizer();
        expect(await tab.evaluate(snapshot)).toMatchObject({ panelWidth: 264, cssVar: "", stored: null, ariaNow: "264" });

        // Reload after reset stays at default.
        await tab.send("Page.reload");
        await waitFor(() => tab.evaluate("document.readyState === 'complete' && !!window.hyperDockWidth"));
        expect(await tab.evaluate("window.beforeCSSWidth")).toBe("");
        expect((await tab.evaluate(snapshot)).panelWidth).toBe(264);
        expect(await tab.evaluate("resizeErrors")).toEqual([]);
    } finally { await tab.close(); }
}, 20_000);

test.skipIf(!CDP)("clamps to 50vw on narrower viewports and supports keyboard controls", async () => {
    const tab = await openTab({ width: 760, height: 800, storedWidth: null, storedMode: "menu" });
    try {
        // 50vw of 760px is 380px (< 480px).
        await tab.dragResizer(300);
        expect(await tab.evaluate(snapshot)).toMatchObject({ panelWidth: 380, stored: "380", ariaMax: "380", ariaNow: "380" });

        // Keyboard interactions on the separator: ArrowLeft, ArrowRight, Home, End, Enter reset.
        await tab.send("Page.bringToFront");
        await tab.evaluate("document.getElementById('dock-panel-resizer').focus()");
        expect(await tab.evaluate("document.activeElement?.id")).toBe("dock-panel-resizer");

        await tab.pressKey("ArrowLeft", "ArrowLeft", 37);
        expect(await tab.evaluate(snapshot)).toMatchObject({ panelWidth: 364, stored: "364", ariaNow: "364" });

        await tab.pressKey("ArrowRight", "ArrowRight", 39);
        expect(await tab.evaluate(snapshot)).toMatchObject({ panelWidth: 380, stored: "380", ariaNow: "380" });

        await tab.pressKey("Home", "Home", 36);
        expect(await tab.evaluate(snapshot)).toMatchObject({ panelWidth: 180, stored: "180", ariaNow: "180" });

        await tab.pressKey("End", "End", 35);
        expect(await tab.evaluate(snapshot)).toMatchObject({ panelWidth: 380, stored: "380", ariaNow: "380" });

        await tab.pressKey("Enter", "Enter", 13);
        expect(await tab.evaluate(snapshot)).toMatchObject({ panelWidth: 264, cssVar: "", stored: null, ariaNow: "264" });
        expect(await tab.evaluate("resizeErrors")).toEqual([]);
    } finally { await tab.close(); }
}, 20_000);

test.skipIf(!CDP)("hides resizer on collapse, restores width on expand, and survives #dock-panel innerHTML refresh", async () => {
    const tab = await openTab({ width: 1280, height: 800, storedWidth: "330", storedMode: "menu" });
    try {
        expect(await tab.evaluate("window.beforeCSSWidth")).toBe("330px");
        expect(await tab.evaluate(snapshot)).toMatchObject({ panelWidth: 330, handleDisplay: "block" });

        // Collapse via the Dock toggle button -> both panel and resizer hide cleanly.
        await tab.evaluate("document.querySelector('[data-action=\"toggle-dock-panel\"]').click()");
        expect(await tab.evaluate(snapshot)).toMatchObject({ mode: "bar", panelDisplay: "none", handleDisplay: "none" });

        // Expand again -> panel returns at persisted 330px and resizer is visible.
        await tab.evaluate("document.querySelector('[data-action=\"toggle-dock-panel\"]').click()");
        expect(await tab.evaluate(snapshot)).toMatchObject({ mode: "menu", panelDisplay: "flex", panelWidth: 330, handleDisplay: "block" });

        // Simulate HTMX innerHTML swap on #dock-panel: resizer stays mounted and draggable.
        await tab.evaluate("document.getElementById('dock-panel').innerHTML = '<div class=\"dock-panel-body\">Refreshed</div>'");
        await tab.dragResizer(40);
        expect(await tab.evaluate(snapshot)).toMatchObject({ panelWidth: 370, stored: "370" });

        // Cards chrome also keeps the resizer visible and draggable without shifting layout.
        await tab.evaluate("document.documentElement.dataset.chrome = 'cards'");
        await tab.dragResizer(-30);
        expect(await tab.evaluate(snapshot)).toMatchObject({ panelWidth: 340, stored: "340", handleDisplay: "block" });
        await tab.evaluate("document.documentElement.dataset.chrome = 'flat'");

        // Right-click on resizer does not start a drag.
        const pt = await tab.evaluate(`(() => {
            const r = document.getElementById('dock-panel-resizer').getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`) as { x: number; y: number };
        await tab.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "right", buttons: 2, clickCount: 1 });
        await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x - 100, y: pt.y, button: "right", buttons: 2, clickCount: 0 });
        await tab.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x - 100, y: pt.y, button: "right", buttons: 0, clickCount: 1 });
        expect((await tab.evaluate(snapshot)).panelWidth).toBe(340);
        expect(await tab.evaluate("resizeErrors")).toEqual([]);
    } finally { await tab.close(); }
}, 20_000);

test.skipIf(!CDP)("invalid or denied localStorage falls back safely without errors", async () => {
    const bad = await openTab({ width: 1280, height: 800, storedWidth: "not-a-number", storedMode: "menu" });
    try {
        expect(await bad.evaluate("window.beforeCSSWidth")).toBe("");
        expect((await bad.evaluate(snapshot)).panelWidth).toBe(264);
        expect(await bad.evaluate("resizeErrors")).toEqual([]);
    } finally { await bad.close(); }

    const denied = await openTab({
        width: 1280,
        height: 800,
        setup: "Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Denied', 'SecurityError'); } });",
    });
    try {
        expect((await denied.evaluate(snapshot)).panelWidth).toBe(264);
        await denied.dragResizer(50);
        expect((await denied.evaluate(snapshot)).panelWidth).toBe(314);
        await denied.doubleClickResizer();
        expect((await denied.evaluate(snapshot)).panelWidth).toBe(264);
        expect(await denied.evaluate("resizeErrors")).toEqual([]);
    } finally { await denied.close(); }
}, 20_000);
