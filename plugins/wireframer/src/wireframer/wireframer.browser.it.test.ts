// FUNCTIONAL test in a headless Chrome of its own (test/chrome/headless.ts; skipped without Chrome): a person
// selects a widget on a Wireframer tab, asks the agent about it in place and sends. Everything between the
// sandboxed page and the agent is real: hyper.popup → canvas.js → the kind's popup function → the shell popup
// beside the selection → /rpc wireframer.ask → the chat turn. Then the tools: leaving Select, panning by a drag.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { hasTestChrome, requireHeadlessChrome, type HeadlessChrome } from "../../../../test/chrome/headless";
import { BOARDS, designFixture } from "../../test/fixture";

// A browser of its own, not the suite's shared one: the keys of this test go to a sandboxed frame, which is a
// process of its own and has the keyboard only while its tab is the front tab of its browser. In the shared
// Chrome other tests bring their tabs to the front in the middle of this one.
let chrome: HeadlessChrome | undefined;
let CDP: string;
const f = await designFixture();
const ctx = f.ctx;
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
    if (!hasTestChrome()) return;
    chrome = await requireHeadlessChrome();
    CDP = chrome.url;
    await ctx.fns.procs.http.loadRoutes({});
    // No background rebuild of every sheet from the first page load: it would outlive this file.
    (ctx.state.procs as any).stylesBootRebuild = true;
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 60, fetch: (req, srv) => ctx.fns.procs.http.handle({ req, server: srv }) });
});
afterAll(async () => { server?.stop(true); f.cleanup(); await chrome?.stop(); });

async function openTab(url: string) {
    const tab: any = await (await fetch(`${CDP}/json/new?${encodeURIComponent(url)}`, { method: "PUT" })).json();
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
    let id = 0;
    const pending = new Map<number, (v: any) => void>();
    ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); pending.get(m.id)?.(m); };
    const send = (method: string, params: Record<string, unknown> = {}) => new Promise<any>((ok) => { const n = ++id; pending.set(n, ok); setTimeout(() => { if (pending.delete(n)) ok({}); }, 10_000); ws.send(JSON.stringify({ id: n, method, params })); });
    const evaluate = async (expression: string) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
    const close = async () => { ws.close(); await fetch(`${CDP}/json/close/${tab.id}`).catch(() => null); };
    return { evaluate, send, close };
}
const until = async <T>(read: () => Promise<T>, ok: (v: T) => boolean, tries = 120) => { let v = await read(); for (let i = 0; i < tries && !ok(v); i++) { await Bun.sleep(50); v = await read(); } return v; };

test.skipIf(!hasTestChrome())("select a widget, ask the agent beside it, send: the turn carries the server-made target", async () => {
    const opened = await f.as.fns.wireframer.open({ file: f.file });
    // The agent points the page at one row: it ends up selected, in the middle of the view.
    const focus = await f.as.fns.wireframer.focus({ widget: "list.card.ann" });
    const tabState = async () => (await ctx.fns.canvas.list({ agentId: f.agent.id })).find((t: any) => t.id === opened.id).state;
    // The window gets its size before the page loads: the design page places its camera for the size it loads at.
    const tab = await openTab("about:blank");
    const closers: Array<() => void> = [];
    try {
        await tab.send("Emulation.setFocusEmulationEnabled", { enabled: true });
        await tab.send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
        await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
        await tab.send("Page.bringToFront");
        await tab.send("Page.navigate", { url: `http://127.0.0.1:${server.port}/agent/${f.agent.id}` });
        const frame = `document.querySelector('[data-canvas-body] iframe[data-canvas-frame="${opened.id}"]')`;
        expect(await until(() => tab.evaluate(`!!(window.__hyperCanvasInstalled && window.htmx && window.hyperPopup && ${frame})`), Boolean)).toBe(true);
        // The page moved to the row and said so (focusDone is written by the page through the bridge).
        const moved = await until(tabState, s => s.focusDone === s.focus?.n && s.selectedWidget?.id === focus.id);
        expect(moved.selectedWidget).toMatchObject({ id: "list.card.ann" });
        // The camera was moved by the page (the row fills the view, whatever zoom that takes) and saved.
        expect(moved.camera.z).toBeGreaterThan(0.25);
        expect(moved.camera.z).toBeLessThanOrEqual(1.5);

        // Where the row really is: the sandboxed page is a target of its own, read through its own connection.
        // The sandboxed page is a target of its own, read through its own connection; a reloaded frame is a new target.
        let frameConn: { id: string; ws: WebSocket; n: number; waits: Map<number, (v: any) => void> } | null = null;
        const frameCall = async (method: string, params: Record<string, unknown>) => {
            const target = (await (await fetch(`${CDP}/json/list`)).json()).find((t: any) => t.type === "iframe" && String(t.url).includes(`/item/${opened.id}/frame`));
            if (!target) return null;
            if (!frameConn || frameConn.id !== target.id || frameConn.ws.readyState !== WebSocket.OPEN) {
                frameConn?.ws.close();
                const ws = new WebSocket(target.webSocketDebuggerUrl);
                await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
                const conn = { id: String(target.id), ws, n: 0, waits: new Map<number, (v: any) => void>() };
                ws.onmessage = e => { const m = JSON.parse(String(e.data)); conn.waits.get(m.id)?.(m); conn.waits.delete(m.id); };
                // The frame is loaded again in the middle of this test (Refresh, a saved file): its target goes away
                // and a call in flight would never be answered. Such a call answers null and the caller asks again.
                ws.onclose = () => { for (const ok of conn.waits.values()) ok(null); conn.waits.clear(); };
                frameConn = conn;
            }
            const conn = frameConn!;
            return new Promise<any>(ok => {
                const id = ++conn.n;
                conn.waits.set(id, ok);
                setTimeout(() => { if (conn.waits.delete(id)) ok(null); }, 3000);
                try { conn.ws.send(JSON.stringify({ id, method, params })); } catch { conn.waits.delete(id); ok(null); }
            });
        };
        closers.push(() => frameConn?.ws.close());
        const inFrame = async (expression: string) => (await frameCall("Runtime.evaluate", { expression, returnByValue: true }))?.result?.result?.value ?? null;
        // Keys meant for the frame reach it only while its document has the focus: checked before each of them.
        const frameHasFocus = async () => { for (let i = 0; i < 40; i++) { if (await inFrame(`document.hasFocus()`)) return true; await Bun.sleep(25); } return false; };
        const rowRect = `(() => { const r = document.querySelector('[data-widget-id="list.card.ann"]').getBoundingClientRect(); return document.getElementById('scene').style.transition ? null : [r.left, r.top, r.width, r.height].map(Math.round); })()`;
        let row = await until(() => inFrame(rowRect), Boolean);
        for (let i = 0, last = ""; i < 40 && last !== JSON.stringify(row); i++) { last = JSON.stringify(row); await Bun.sleep(100); row = await inFrame(rowRect); }
        // wireframer.focus put the row in the middle of the view (under the 29px toolbar).
        expect(Math.abs(row[0] + row[2] / 2 - 655 / 2)).toBeLessThan(3);
        const box = await tab.evaluate(`(() => { const r = ${frame}.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()`);
        // A plain click on the row (Select is the default tool), then Enter: the person's own gesture inside the frame.
        const at = [box[0] + row[0] + row[2] / 2, box[1] + row[1] + row[3] / 2, box[0], box[1], box[2], box[3]];
        for (const type of ["mousePressed", "mouseReleased"]) await tab.send("Input.dispatchMouseEvent", { type, x: at[0], y: at[1], button: "left", clickCount: 1 });
        expect(await tab.evaluate(`document.activeElement === ${frame}`)).toBe(true);
        expect(await frameHasFocus()).toBe(true);
        for (const type of ["rawKeyDown", "keyUp"]) await tab.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });

        const popup = `(() => { const d = document.getElementById('app-popup'), form = d.querySelector('form[hx-popup="wireframer.ask"]'); if (!d.open || !form) return null; const r = d.getBoundingClientRect();
            return { kind: d.dataset.popupKind, modal: d.matches(':modal'), titleBar: document.getElementById('app-popup-title').getClientRects().length, value: form.querySelector('textarea').value,
                send: (() => { const b = form.querySelector('button.w-send[type="submit"]').getBoundingClientRect(), box = form.querySelector('.w-composer-box').getBoundingClientRect(); return b.width === b.height && b.left > box.left && b.right < box.right && b.bottom < box.bottom; })(), target: form.querySelector('[data-role="ask-target"]').textContent,
                keys: (() => { const k = form.querySelector('.w-composer-keys'), s = form.querySelector('button.w-send'); return k && k.getClientRects().length && k.scrollWidth <= k.clientWidth && k.getBoundingClientRect().right <= s.getBoundingClientRect().left ? k.textContent : ''; })(),
                focused: document.activeElement === form.querySelector('textarea'), box: [r.left, r.top, r.width, r.height] }; })()`;
        const shown = await until(() => tab.evaluate(popup), Boolean);
        // When the popup did not come, say what the shell and the page looked like instead of "null is not an object".
        if (!shown) throw new Error("the Ask popup did not open: " + await tab.evaluate(`JSON.stringify({ open: document.getElementById('app-popup').open, kind: document.getElementById('app-popup').dataset.popupKind ?? null, body: document.getElementById('app-popup-body').innerHTML.slice(0, 160), hasFocus: document.hasFocus(), active: document.activeElement?.tagName, visible: document.visibilityState, generation: window.hyperPopup.generation() })`) + " frame " + JSON.stringify(await inFrame(`JSON.stringify({ picked: document.querySelector('[data-picked]')?.dataset.widgetId ?? null, active: document.activeElement?.id || document.activeElement?.tagName, hasFocus: document.hasFocus(), mode: document.getElementById('view').dataset.mode })`)));
        // No title bar; the round send button sits inside the field, as in the chat, the keys in full left of it.
        expect(shown).toMatchObject({ kind: "anchored", modal: false, titleBar: 0, send: true, keys: "↵ send · ⇧↵ new line · Esc close", target: "01 / People › Ann <Lee>", focused: true });
        // Beside the selection, inside the frame's area and fully on screen — not in the middle of the page as a modal.
        const [x, y, w, h] = shown.box;
        expect(x).toBeGreaterThanOrEqual(at[2]); expect(x + w).toBeLessThanOrEqual(1400);
        expect(y).toBeGreaterThan(at[1]); expect(y + h).toBeLessThanOrEqual(900);
        expect(w).toBeLessThanOrEqual(360);

        // An empty form is not sent. Shift+Enter makes a new line, Enter sends — as in the chat.
        const key = async (k: Record<string, unknown>) => { for (const type of [k.text ? "keyDown" : "rawKeyDown", "keyUp"]) await tab.send("Input.dispatchKeyEvent", { type, ...k }); };
        await key({ key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await Bun.sleep(150);
        expect(await tab.evaluate(popup)).toMatchObject({ kind: "anchored", value: "" });
        await tab.send("Input.insertText", { text: "make it" });
        await key({ key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 8, text: "\r" });
        await tab.send("Input.insertText", { text: "bold" });
        expect((await tab.evaluate(popup)).value).toBe("make it\nbold");
        await key({ key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        expect(await until(() => tab.evaluate(`document.getElementById('app-popup').open`), v => v === false)).toBe(false);
        expect(await tab.evaluate(`document.activeElement === ${frame}`)).toBe(true);   // the focus goes back to the design

        const turns = (await ctx.fns.session.getMessages({ id: f.agent.id })).filter((m: any) => m.role === "user" && m.message_type !== "canvas_ping");
        expect(turns.map((m: any) => m.content)).toEqual([`make it\nbold\n\n<design-target design="People" folder="designs/people" board="list" caption="01 / People" kind="widget" id="list.card.ann" label="Ann &lt;Lee&gt;" file="designs/people/boards/list.ts" line="3" tab="${opened.id}"/>`]);
        // The chat shows what was typed and, under it, what it is about.
        const bubble = await until(() => tab.evaluate(`(() => { const m = [...document.querySelectorAll('.w-msg[data-role="user"]')].pop(); return m ? { text: m.querySelector('.w-msg-text')?.textContent ?? '', caption: m.querySelector('.w-msg-caption')?.textContent ?? '' } : null; })()`), Boolean);
        expect(bubble.text).toContain("make it\nbold");
        expect(bubble.text).not.toContain("design-target");
        expect(bubble.caption).toBe("People › 01 / People › Ann <Lee>");

        // Asking again and pressing Escape closes the popup and sends nothing; so does a click outside it.
        for (const type of ["mousePressed", "mouseReleased"]) await tab.send("Input.dispatchMouseEvent", { type, x: at[0], y: at[1], button: "left", clickCount: 1 });
        expect(await frameHasFocus()).toBe(true);
        for (const type of ["rawKeyDown", "keyUp"]) await tab.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        expect(await until(() => tab.evaluate(popup), Boolean)).toMatchObject({ kind: "anchored", focused: true });
        for (const type of ["rawKeyDown", "keyUp"]) await tab.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        expect(await until(() => tab.evaluate(`document.getElementById('app-popup').open`), v => v === false)).toBe(false);
        expect(await frameHasFocus()).toBe(true);
        for (const type of ["rawKeyDown", "keyUp"]) await tab.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        expect(await until(() => tab.evaluate(popup), Boolean)).toMatchObject({ kind: "anchored" });
        for (const type of ["mousePressed", "mouseReleased"]) await tab.send("Input.dispatchMouseEvent", { type, x: at[2] + 40, y: at[3] + at[5] - 20, button: "left", clickCount: 1 });
        expect(await until(() => tab.evaluate(`document.getElementById('app-popup').open`), v => v === false)).toBe(false);
        expect((await ctx.fns.session.getMessages({ id: f.agent.id })).filter((m: any) => m.role === "user" && m.message_type !== "canvas_ping")).toHaveLength(1);

        // The tools. That click on the empty canvas cleared the selection; the row is still where it was on screen.
        const press = async (x: number, y: number) => { for (const type of ["mousePressed", "mouseReleased"]) await tab.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 }); };
        const dragBy = async (dx: number) => {
            await tab.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at[0], y: at[1], button: "left", buttons: 1, clickCount: 1 });
            for (const step of [0.25, 0.5, 0.75, 1]) await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0] + dx * step, y: at[1], button: "left", buttons: 1 });
            await tab.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at[0] + dx, y: at[1], button: "left", buttons: 0, clickCount: 1 });
        };
        const tools = `(() => { const q = id => document.getElementById(id), r = document.querySelector('[data-widget-id="list.card.ann"]').getBoundingClientRect(); return { select: q('inspect-toggle').getAttribute('aria-pressed'), hand: q('hand').getAttribute('aria-pressed'), row: !q('wf-context').hidden, picked: document.querySelector('[data-picked]')?.dataset.widgetId ?? null, left: Math.round(r.left), top: Math.round(r.top), rowBottom: q('wf-context').getBoundingClientRect().bottom, viewTop: q('view').getBoundingClientRect().top }; })()`;
        const start = await until(() => inFrame(tools), t => t?.picked === null);
        expect(start).toMatchObject({ select: "true", hand: "false", row: false, picked: null, left: row[0], top: row[1] });
        // With Select a drag moves the canvas and selects nothing; a click still selects.
        await dragBy(60);
        expect(await until(() => inFrame(tools), t => t.left === row[0] + 60)).toMatchObject({ picked: null, left: row[0] + 60, top: row[1] });
        await dragBy(-60);
        expect(await until(() => inFrame(tools), t => t.left === row[0])).toMatchObject({ picked: null, left: row[0] });
        await press(at[0], at[1]);
        const picked = await until(() => inFrame(tools), t => t.picked === "list.card.ann");
        // The selection row is a row of its own above the canvas — it covers nothing — and the boards did not jump.
        expect(picked).toMatchObject({ picked: "list.card.ann", row: true, left: row[0], top: row[1] });
        expect(picked.rowBottom).toBeLessThanOrEqual(picked.viewTop);
        // Shift+click adds another widget: it is outlined as one of the others, the row counts it, the tab state
        // names it, and Ask is about both. Shift+click on it again takes it out.
        const bob = await inFrame(`(() => { const r = document.querySelector('[data-widget-id="list.card.bob"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
        const shiftClick = async () => { for (const type of ["mousePressed", "mouseReleased"]) await tab.send("Input.dispatchMouseEvent", { type, x: at[2] + bob[0], y: at[3] + bob[1], button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1, modifiers: 8 }); };
        const many = `JSON.stringify({ first: document.querySelector('[data-picked]')?.dataset.widgetId ?? null, also: [...document.querySelectorAll('[data-picked-also]')].map(n => n.dataset.widgetId), row: document.getElementById('wf-selected').textContent })`;
        await shiftClick();
        expect(JSON.parse(await until(() => inFrame(many), v => JSON.parse(v).also.length === 1))).toEqual({ first: "list.card.ann", also: ["list.card.bob"], row: "list.card.ann · list.ts:3  + 1 more" });
        expect((await until(tabState, st => !!st.selectedWidgets)).selectedWidgets).toEqual([{ id: "list.card.bob", boardId: "list" }]);
        expect(await frameHasFocus()).toBe(true);
        await key({ key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        expect(await until(() => tab.evaluate(popup), Boolean)).toMatchObject({ kind: "anchored", target: "01 / People › Ann <Lee> + 1 more" });
        await key({ key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        expect(await until(() => tab.evaluate(`document.getElementById('app-popup').open`), v => v === false)).toBe(false);
        await shiftClick();
        expect(JSON.parse(await until(() => inFrame(many), v => JSON.parse(v).also.length === 0))).toMatchObject({ first: "list.card.ann", also: [] });
        expect((await until(tabState, st => !st.selectedWidgets)).selectedWidgets ?? null).toBeNull();
        // Esc first clears the selection, then leaves Select: the tool is Hand, where a click selects nothing.
        expect(await frameHasFocus()).toBe(true);
        await key({ key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        expect(await until(() => inFrame(tools), t => t.picked === null)).toMatchObject({ select: "true", row: false, left: row[0], top: row[1] });
        expect(await frameHasFocus()).toBe(true);
        await key({ key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        expect(await until(() => inFrame(tools), t => t.hand === "true")).toMatchObject({ select: "false", hand: "true" });
        await press(at[0], at[1]);
        await dragBy(40);
        expect(await until(() => inFrame(tools), t => t.left === row[0] + 40)).toMatchObject({ picked: null, left: row[0] + 40 });
        // Leaving Select stays with the tab: Refresh draws the boards again and the tool is still Hand.
        expect((await until(tabState, st => st.tool === "hand")).tool).toBe("hand");
        // The old page is marked, so what is read next is known to be the page loaded again and not the one that
        // is about to go (on a busy machine the reload lands late, and the old page looks just the same).
        await inFrame(`(() => { window.__beforeRefresh = true; document.getElementById('wf-refresh').click(); })()`);
        const reloaded = `(() => { if (window.__beforeRefresh || !document.querySelector('.wf-board')) return null; return ${tools}; })()`;
        expect(await until(() => inFrame(reloaded), Boolean, 400)).toMatchObject({ select: "false", hand: "true", picked: null });
        expect(await frameHasFocus()).toBe(true);
        // V brings Select back.
        await key({ key: "v", code: "KeyV", windowsVirtualKeyCode: 86 });
        expect(await until(() => inFrame(tools), t => t.select === "true")).toMatchObject({ select: "true", hand: "false" });
        // The frame was loaded again a moment ago: the browser routes the mouse to its new document only once that
        // document has been drawn. A plain move over the row is seen by the page (it outlines what is under the
        // pointer) — then the gestures below are known to reach it.
        expect(await until(async () => { await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0] + 1, y: at[1], button: "none", buttons: 0 }); await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0], y: at[1], button: "none", buttons: 0 }); return inFrame(`!!document.querySelector('[data-hovered]')`); }, Boolean, 200)).toBe(true);
        // Space pans with Select too, and the click that ends such a pan picks nothing — even with Space let go first.
        const before = await inFrame(tools);
        expect(await frameHasFocus()).toBe(true);
        await tab.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
        await tab.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at[0], y: at[1], button: "left", buttons: 1, clickCount: 1 });
        await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0] + 30, y: at[1], button: "left", buttons: 1 });
        await tab.send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
        await tab.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at[0] + 30, y: at[1], button: "left", buttons: 0, clickCount: 1 });
        expect(await until(() => inFrame(tools), t => t.left === before.left + 30)).toMatchObject({ picked: null, left: before.left + 30 });
        expect((await tabState()).selectedWidget ?? null).toBeNull();

        // A click on a board caption (a real button) picks the board and leaves the keyboard with the canvas:
        // Enter then asks about that board instead of pressing the caption again.
        const cap = await inFrame(`(() => { const r = document.querySelector('.wf-board .wf-caption').getBoundingClientRect(); return [r.left + 20, r.top + r.height / 2]; })()`);
        await press(at[2] + cap[0], at[3] + cap[1]);
        expect(await until(() => inFrame(tools), t => t.picked === "screen.list")).toMatchObject({ picked: "screen.list", row: true });
        expect(await inFrame(`document.activeElement?.id`)).toBe("view");
        expect(await frameHasFocus()).toBe(true);
        await key({ key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        expect(await until(() => tab.evaluate(popup), Boolean)).toMatchObject({ kind: "anchored", target: "01 / People", focused: true });
        await key({ key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        expect(await until(() => tab.evaluate(`document.getElementById('app-popup').open`), v => v === false)).toBe(false);
        // Code opens on the source of what is selected, also after another file was looked at.
        const code = `(() => { const d = document.getElementById('wf-code'), p = d.querySelector('select'); return { open: d.open, file: p.value, text: d.querySelector('pre').textContent.slice(0, 40), marked: d.querySelector('pre .wf-line')?.textContent.slice(0, 29) ?? null }; })()`;
        await inFrame(`[...document.querySelectorAll('#wf-context button')].find(b => b.textContent === 'Code').click()`);
        // …with the line where the selection is written marked: for a board, where its function starts
        expect(await inFrame(code)).toMatchObject({ open: true, file: "designs/people/boards/list.ts", marked: "export default async function" });
        await inFrame(`(() => { const d = document.getElementById('wf-code'), p = d.querySelector('select'); p.value = 'designs/people/studio.json'; p.dispatchEvent(new Event('change')); d.close(); })()`);
        await inFrame(`[...document.querySelectorAll('#wf-context button')].find(b => b.textContent === 'Code').click()`);
        expect(await inFrame(code)).toMatchObject({ open: true, file: "designs/people/boards/list.ts" });
        await inFrame(`document.getElementById('wf-code').close()`);

        // Touch. A finger that moves drags the canvas and picks nothing; a tap picks.
        const spot = async () => { const t = await inFrame(tools); return { t, x: at[2] + t.left + row[2] / 2, y: at[3] + t.top + row[3] / 2 }; };
        const touch = (type: string, points: Array<{ x: number; y: number }>) => tab.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(p => ({ ...p, id: 1 })) });
        await key({ key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        const calm = await until(spot, v => v.t.picked === null);
        expect(calm.t).toMatchObject({ picked: null, select: "true" });
        await touch("touchStart", [{ x: calm.x, y: calm.y }]);
        for (const dx of [12, 24, 36, 48]) await touch("touchMove", [{ x: calm.x + dx, y: calm.y }]);
        await touch("touchEnd", []);
        const dragged = await until(spot, v => v.t.left === calm.t.left + 48);
        expect(dragged.t).toMatchObject({ picked: null, left: calm.t.left + 48, top: calm.t.top });
        await touch("touchStart", [{ x: dragged.x, y: dragged.y }]);
        await touch("touchEnd", []);
        expect((await until(spot, v => v.t.picked === "list.card.ann")).t).toMatchObject({ picked: "list.card.ann", left: dragged.t.left });

        // Keys of the canvas: ] and [ step through the boards, F fits them all.
        expect(await frameHasFocus()).toBe(true);
        await key({ key: "]", code: "BracketRight", windowsVirtualKeyCode: 221 });
        expect((await until(() => inFrame(tools), t => t.picked === "screen.detail")).picked).toBe("screen.detail");
        await key({ key: "[", code: "BracketLeft", windowsVirtualKeyCode: 219 });
        expect((await until(() => inFrame(tools), t => t.picked === "screen.list")).picked).toBe("screen.list");
        await key({ key: "f", code: "KeyF", windowsVirtualKeyCode: 70 });
        const fitted = await until(() => inFrame(`(() => { const v = document.getElementById('view').getBoundingClientRect(), all = [...document.querySelectorAll('.wf-board')].map(b => b.getBoundingClientRect()); return all.every(r => r.left >= v.left && r.right <= v.right && r.top >= v.top) ? { zoom: document.getElementById('reset').textContent } : null; })()`), Boolean);
        expect(fitted).toBeTruthy();

        // Browse (B): the mock-up is walked like a page. A drag over a row selects its text instead of moving the
        // canvas, a click picks nothing, and the choice stays with the tab. V goes back and drops the text selection.
        const walk = `(() => { const q = id => document.getElementById(id), label = document.querySelector('[data-widget-id="list.card.ann"] .w-row-label'), r = label.getBoundingClientRect(); return { browse: q('browse').getAttribute('aria-pressed'), select: q('inspect-toggle').getAttribute('aria-pressed'), hand: q('hand').getAttribute('aria-pressed'), mode: q('view').dataset.mode, userSelect: getComputedStyle(label).userSelect, text: String(getSelection()), picked: document.querySelector('[data-picked]')?.dataset.widgetId ?? null, hovered: !!document.querySelector('[data-hovered]'), box: [r.left, r.top, r.width, r.height].map(Math.round), bar: getComputedStyle(document.querySelector('.tools')).backgroundColor, page: getComputedStyle(document.body).backgroundColor }; })()`;
        const still = await inFrame(walk);
        expect(still).toMatchObject({ browse: "false", select: "true", mode: "normal", userSelect: "none", text: "" });
        // the toolbar is the document white of the active canvas tab above it, not the grey of the chrome
        expect(still.bar).toBe(still.page);
        expect(await frameHasFocus()).toBe(true);
        await key({ key: "b", code: "KeyB", windowsVirtualKeyCode: 66 });
        expect(await until(() => inFrame(walk), t => t.browse === "true")).toMatchObject({ browse: "true", select: "false", hand: "false", mode: "browse", userSelect: "text", picked: "screen.list" });
        const label = still.box, ly = at[3] + label[1] + label[3] / 2, lx = at[2] + label[0];
        await tab.send("Input.dispatchMouseEvent", { type: "mousePressed", x: lx + 1, y: ly, button: "left", buttons: 1, clickCount: 1 });
        for (const step of [0.25, 0.5, 0.75, 1]) await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: lx + 1 + (label[2] - 2) * step, y: ly, button: "left", buttons: 1 });
        await tab.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: lx + label[2] - 1, y: ly, button: "left", buttons: 0, clickCount: 1 });
        const walked = await until(() => inFrame(walk), t => t.text.length > 0);
        expect("Ann <Lee>").toContain(walked.text.trim());
        expect(walked.text.trim().length).toBeGreaterThan(2);
        // …the canvas stayed where it was, nothing is outlined and the selection is the board picked before
        expect(walked).toMatchObject({ box: label, picked: "screen.list", hovered: false });
        await press(lx + label[2] / 2, ly);
        expect(await until(tabState, st => st.tool === "browse")).toMatchObject({ tool: "browse", selectedWidget: { id: "screen.list" } });
        expect((await inFrame(walk)).picked).toBe("screen.list");
        await key({ key: "v", code: "KeyV", windowsVirtualKeyCode: 86 });
        expect(await until(() => inFrame(walk), t => t.select === "true")).toMatchObject({ browse: "false", select: "true", mode: "normal", userSelect: "none", text: "", box: label });
        expect((await until(tabState, st => st.tool === "select")).tool).toBe("select");

        // The tab follows the folder. A board file is saved: the frame draws itself again with the new text, the
        // changed board is outlined, and the camera and the selection are where they were.
        // (the camera of the fit has been saved: the page posts it a moment after the key)
        const cameraBefore = (await until(tabState, st => Math.round(Number(st.camera?.z) * 100) + "%" === fitted.zoom)).camera;
        expect(Math.round(cameraBefore.z * 100) + "%").toBe(fitted.zoom);
        writeFileSync(join(f.folder, "boards", "detail.ts"), BOARDS.detail!.replace("Ann Lee", "Ann B. Lee"));
        const redrawn = await until(() => inFrame(`(() => { const t = document.querySelector('[data-widget-id="detail.title"]')?.textContent || ''; return t.includes('Ann B. Lee') ? { changed: [...document.querySelectorAll('.wf-board[data-changed]')].map(b => b.dataset.widgetId), picked: document.querySelector('[data-picked]')?.dataset.widgetId ?? null, zoom: document.getElementById('reset').textContent } : null; })()`), Boolean, 200);
        expect(redrawn).toEqual({ changed: ["screen.detail"], picked: "screen.list", zoom: fitted.zoom });
        expect((await tabState()).camera).toEqual(cameraBefore);

        // The shell popup is shared. A popup asked for by a frame never takes the place of a modal that is open,
        // and an answer made for a popup that has since changed hands is recognised as stale.
        const shared = await tab.evaluate(`(() => { const p = window.hyperPopup, d = document.getElementById('app-popup'), out = {};
            p.content('<p id="modal-mark">secret form</p>', 'Modal', '');
            out.refused = p.loading('', 'anchored', { x: 400, y: 300 }) === false;
            out.modalKept = d.open && d.matches(':modal') && !!document.getElementById('modal-mark');
            p.close();
            const made = p.generation();
            out.opened = p.loading('', 'anchored', { x: 400, y: 300 }) === true && d.dataset.popupKind === 'anchored';
            out.oldIsStale = p.stale({ popupGeneration: made });
            out.ownIsFresh = !p.stale({ popupGeneration: p.generation() });
            const own = p.generation();
            // content without a kind is the anchored popup's own next content: it stays where it is, same owner
            p.content('<p>next</p>', '', '');
            out.continued = d.dataset.popupKind === 'anchored' && !d.matches(':modal') && !p.stale({ popupGeneration: own });
            // a popup of another kind takes it over as a modal, and the anchored one's requests go stale
            p.content('<p>a modal takes over</p>', 'Modal', 'details');
            out.takenOver = d.matches(':modal') && p.stale({ popupGeneration: own });
            p.close();
            out.modalOnlyKeepsGeneration = (() => { const g = p.generation(); p.content('<p>x</p>', 'M', ''); p.close(); return p.generation() === g; })();
            return out; })()`);
        expect(shared).toEqual({ refused: true, modalKept: true, opened: true, oldIsStale: true, ownIsFresh: true, continued: true, takenOver: true, modalOnlyKeepsGeneration: true });
    } finally {
        for (const close of closers) close();
        await tab.close();
    }
}, 60_000);
