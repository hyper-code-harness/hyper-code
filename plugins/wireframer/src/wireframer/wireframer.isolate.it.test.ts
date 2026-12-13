// An ISOLATED design in a real browser (a headless Chrome of its own; skipped without Chrome): the content of a
// board lives in a shadow root, the design's stylesheet styles that root and nothing else, and everything the
// page does with a widget — hover, click, Parent, a selection restored from the tab state — crosses the root.
// The frame is opened as a page of its own: no Hyper shell is needed to look at what the page draws and marks.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { hasTestChrome, requireHeadlessChrome, type HeadlessChrome } from "../../../../test/chrome/headless";
import { designFixture } from "../../test/fixture";

let chrome: HeadlessChrome | undefined;
let CDP: string;
const CSS = `@property --wf-x { syntax: "<length>"; inherits: false; initial-value: 0px; }
@font-face { font-family: "WfProbe"; src: local("Arial"); }
:host { background: rgb(1, 2, 3); }
.tools, [data-widget-id="list.card.ann"] { letter-spacing: 3px; }`;
const f = await designFixture({ boards: ["list", "detail"], manifest: { isolate: true }, css: CSS });
const ctx = f.ctx;
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
    if (!hasTestChrome()) return;
    chrome = await requireHeadlessChrome();
    CDP = chrome.url;
    await ctx.fns.procs.http.loadRoutes({});
    (ctx.state.procs as any).stylesBootRebuild = true;
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 60, fetch: (req, srv) => ctx.fns.procs.http.handle({ req, server: srv }) });
});
afterAll(async () => { server?.stop(true); f.cleanup(); await chrome?.stop(); });
const until = async <T>(read: () => Promise<T>, ok: (v: T) => boolean, tries = 120) => { let v = await read(); for (let i = 0; i < tries && !ok(v); i++) { await Bun.sleep(50); v = await read(); } return v; };

test.skipIf(!hasTestChrome())("an isolated board: its stylesheet stays inside its shadow root, and selection goes through the root", async () => {
    const opened = await f.as.fns.wireframer.open({ file: f.file });
    const tab: any = await (await fetch(`${CDP}/json/new?about:blank`, { method: "PUT" })).json();
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
    let n = 0;
    const waits = new Map<number, (v: any) => void>();
    ws.onmessage = e => { const m = JSON.parse(String(e.data)); waits.get(m.id)?.(m); waits.delete(m.id); };
    const send = (method: string, params: Record<string, unknown> = {}) => new Promise<any>(ok => { const id = ++n; waits.set(id, ok); setTimeout(() => { if (waits.delete(id)) ok({}); }, 10_000); ws.send(JSON.stringify({ id, method, params })); });
    const evaluate = async (expression: string) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value ?? null;
    try {
        await send("Emulation.setDeviceMetricsOverride", { width: 1300, height: 900, deviceScaleFactor: 1, mobile: false });
        await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
        const url = `http://127.0.0.1:${server.port}/canvas/${f.agent.id}/item/${opened.id}/frame`;
        const load = async () => {
            await send("Page.navigate", { url });
            expect(await until(() => evaluate(`!!(window.wfRoots && document.querySelector('[data-wf-isolate]')?.shadowRoot?.querySelector('[data-widget-id="list.card.ann"]'))`), Boolean)).toBe(true);
        };
        await load();
        const root = `document.querySelector('.wf-board[data-widget-id="screen.list"] [data-wf-isolate]').shadowRoot`;
        const look = JSON.parse(await evaluate(`(() => { const host = document.querySelector('[data-wf-isolate]'), root = ${root}; const css = el => getComputedStyle(el); return JSON.stringify({
            roots: document.querySelectorAll('[data-wf-isolate]').length, templatesLeft: document.querySelectorAll('[data-wf-isolate] > template').length,
            lightChildren: host.children.length,
            host: css(host).backgroundColor, hostFont: css(host).fontSize, pageFont: css(document.body).fontSize, hostInk: css(host).color, hostDisplay: css(host).display,
            inside: css(root.querySelector('[data-widget-id="list.card.ann"]')).letterSpacing,
            outside: css(document.querySelector('.tools')).letterSpacing,
            hyperCardBorder: css(root.querySelector('[data-widget-id="list.card"]')).borderTopWidth,
            hoisted: document.getElementById('wf-hoisted')?.textContent ?? '',
            inDocument: [...document.querySelectorAll('style')].some(s => s.id !== 'wf-hoisted' && s.textContent.includes('rgb(1, 2, 3)')),
            sheets: root.adoptedStyleSheets.length, shared: root.adoptedStyleSheets[1] === document.querySelectorAll('[data-wf-isolate]')[1].shadowRoot.adoptedStyleSheets[1],
        }); })()`));
        // every board of the design has a root of its own; the content is in it, not beside it
        expect(look).toMatchObject({ roots: 2, templatesLeft: 0, lightChildren: 0, sheets: 3, shared: true });
        // the design's sheet styles the root — its :host too — and nothing of the page around it
        expect(look).toMatchObject({ host: "rgb(1, 2, 3)", inside: "3px", outside: "normal", inDocument: false });
        // nothing is inherited from the page either (its 14px, its ink); the board's frame is still the page's
        expect(look).toMatchObject({ pageFont: "14px", hostFont: "16px", hostInk: "rgb(0, 0, 0)", hostDisplay: "flex" });
        // the widget library's own styles do not reach in: a w.card has no border here
        expect(look.hyperCardBorder).toBe("0px");
        // what only works at document level was copied there
        expect(look.hoisted).toContain("@property --wf-x");
        expect(look.hoisted).toContain("@font-face");

        const center = async (id: string) => JSON.parse(await evaluate(`(() => { const r = ${root}.querySelector('[data-widget-id="${id}"]').getBoundingClientRect(); return JSON.stringify([Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]); })()`)) as [number, number];
        const state = () => evaluate(`JSON.stringify({ hovered: ${root}.querySelector('[data-hovered]')?.dataset.widgetId ?? null, picked: (${root}.querySelector('[data-picked]') ?? document.querySelector('[data-picked]'))?.dataset.widgetId ?? null, also: [...${root}.querySelectorAll('[data-picked-also]')].map(n => n.dataset.widgetId), row: document.getElementById('wf-selected').textContent, rowShown: !document.getElementById('wf-context').hidden })`).then(v => JSON.parse(v));
        // the pointer over a widget inside the root marks it…
        const bob = await center("list.card.bob");
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: bob[0], y: bob[1], button: "none", buttons: 0 });
        expect((await until(state, s => s.hovered === "list.card.bob")).hovered).toBe("list.card.bob");
        // …a click selects it, and the row says where it is written
        const ann = await center("list.card.ann");
        for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: ann[0], y: ann[1], button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
        expect(await until(state, s => s.picked === "list.card.ann")).toMatchObject({ picked: "list.card.ann", rowShown: true, row: expect.stringMatching(/^list\.card\.ann · list\.ts:\d+$/) });
        // Shift+click adds another one of the same root
        const again = await center("list.card.bob");
        for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: again[0], y: again[1], button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1, modifiers: 8 });
        expect((await until(state, s => s.also.length === 1)).also).toEqual(["list.card.bob"]);
        // Parent climbs inside the root, then out of it to the board
        await evaluate(`document.getElementById('wf-parent').click()`);
        expect((await until(state, s => s.picked === "list.L3c119")).picked).toBe("list.L3c119");
        await evaluate(`document.getElementById('wf-parent').click()`);
        expect((await until(state, s => s.picked === "list.card")).picked).toBe("list.card");
        await evaluate(`document.getElementById('wf-parent').click()`);
        expect((await until(state, s => s.picked === "screen.list")).picked).toBe("screen.list");
        expect(await evaluate(`document.getElementById('wf-parent').disabled`)).toBe(true);

        // Browse reaches into the root: the text of an isolated board is selectable with that tool and with no other.
        const selectable = () => evaluate(`getComputedStyle(${root}.querySelector('[data-widget-id="list.card.ann"] .w-row-label')).userSelect`);
        expect(await selectable()).toBe("none");
        await evaluate(`document.getElementById('browse').click()`);
        expect(await until(selectable, v => v === "text")).toBe("text");
        await evaluate(`document.getElementById('inspect-toggle').click()`);
        expect(await until(selectable, v => v === "none")).toBe("none");

        // A selection kept in the tab state is found inside the root when the page loads.
        await ctx.fns.canvas.setState({ agentId: f.agent.id, itemId: opened.id, state: { selectedWidget: { id: "list.card.bob", boardId: "list" } } });
        await load();
        expect(await until(state, s => s.picked === "list.card.bob")).toMatchObject({ picked: "list.card.bob", rowShown: true });
    } finally { ws.close(); await fetch(`${CDP}/json/close/${tab.id}`).catch(() => null); }
}, 60_000);
