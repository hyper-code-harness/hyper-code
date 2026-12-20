// FUNCTIONAL test in a real (headless) Chrome: selecting text inside a chat message reveals the
// floating [ Quote ⌘L | Side Question ⌘E ] popover; Quote / ⌘L cites the excerpt in the composer;
// Side Question / ⌘E opens a hidden side-fork in the canvas beside the parent chat without
// modifying the parent transcript. Skipped without Chrome.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import { testChrome } from "../../test/chrome/headless";

const CDP = (await testChrome()) ?? "";
const ctx: any = await mkTestCtx();
let server: ReturnType<typeof Bun.serve>;
const sheets: string[] = [];

beforeAll(async () => {
    await ctx.fns.procs.http.loadRoutes({});
    for (const href of ["/w/w.css", "/canvas/canvas.css"]) {
        const style = (ctx.state.procs.styles ?? []).find((s: any) => s.href === href);
        if (CDP && style) {
            style.key = `${style.key}_sel_${process.pid}`;
            sheets.push(await ctx.fns.procs.styles.build({ abs: style.abs, key: style.key, force: true }));
        }
    }
    (ctx.state.procs as any).stylesBootRebuild = true;
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 60, fetch: (req, srv) => ctx.fns.procs.http.handle({ req, server: srv }) });
});

afterAll(async () => {
    server?.stop(true);
    for (const file of sheets.flatMap(s => [s, s.replace(/\.css$/, ".in.css")])) {
        await Bun.file(file).delete().catch(() => undefined);
    }
});

async function openTab(url: string) {
    const tab: any = await (await fetch(`${CDP}/json/new?${encodeURIComponent(url)}`, { method: "PUT" })).json();
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
    let id = 0;
    const pending = new Map<number, (v: any) => void>();
    const errors: string[] = [];
    ws.onmessage = (e) => {
        const m = JSON.parse(String(e.data));
        if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); return; }
        if (m.method === "Runtime.exceptionThrown") {
            errors.push(String(m.params?.exceptionDetails?.text ?? m.params?.exceptionDetails?.exception?.description ?? "exception"));
        }
        if (m.method === "Runtime.consoleAPICalled" && m.params?.type === "error") {
            errors.push((m.params.args ?? []).map((a: any) => a.value ?? a.description ?? "").join(" "));
        }
    };
    const send = (method: string, params: Record<string, unknown> = {}) =>
        new Promise<any>((ok) => { pending.set(++id, ok); ws.send(JSON.stringify({ id, method, params })); });
    const evaluate = (expression: string) =>
        send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }).then((m: any) => m.result?.result?.value);
    await send("Runtime.enable");
    await send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
    const close = async () => { ws.close(); await fetch(`${CDP}/json/close/${tab.id}`).catch(() => null); };
    return { send, evaluate, errors, close };
}

test.skipIf(!CDP)("selection popover quotes into composer (click + Mod+L) and opens side chat in canvas (click + Mod+E)", async () => {
    const agent = await ctx.fns.agent.start({ model: "mock:test", title: "Selection test" });
    const m0 = await ctx.fns.session.appendMessage({ id: agent.id, message: { role: "user", content: "Explain the cache strategy." } });
    await ctx.fns.session.appendEvent({ id: agent.id, event: { type: "user", text: "Explain the cache strategy.", messageIdx: m0.idx, ts: Date.now() - 2000 } });
    const m1 = await ctx.fns.session.appendMessage({
        id: agent.id,
        message: { role: "assistant", content: "Entries expire using a deterministic sliding window.\n\nEviction runs before each write." },
    });
    await ctx.fns.session.appendEvent({
        id: agent.id,
        event: { type: "assistant", text: "Entries expire using a deterministic sliding window.\n\nEviction runs before each write.", messageIdx: m1.idx, ts: Date.now() - 1000 },
    });

    const tab = await openTab(`http://127.0.0.1:${server.port}/agent/${agent.id}`);
    try {
        for (let i = 0; i < 120; i++) {
            const ready = await tab.evaluate("!!(window.__hyperChatControllerInstalled && window.__hyperCanvasInstalled && window.hyperKeys && window.hyperCommands?.['chat.quoteSelection'] && document.querySelector('#messages .w-msg[data-role=\"agent\"]'))");
            if (ready) break;
            await Bun.sleep(50);
        }

        const mac = await tab.evaluate("/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)");
        const modMask = mac ? 4 : 2;
        const expectedQuoteKey = mac ? "⌘L" : "Ctrl+L";
        const expectedSideKey = mac ? "⌘E" : "Ctrl+E";

        const selectPhrase = async (selector: string, phrase: string) => {
            const ok = await tab.evaluate(`(() => {
                window.focus();
                if (document.activeElement?.tagName === 'IFRAME') document.activeElement.blur();
                const host = document.querySelector(${JSON.stringify(selector)});
                if (!host) return false;
                const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
                let node;
                while ((node = walker.nextNode())) {
                    const idx = node.nodeValue.indexOf(${JSON.stringify(phrase)});
                    if (idx >= 0) {
                        const range = document.createRange();
                        range.setStart(node, idx);
                        range.setEnd(node, idx + ${phrase.length});
                        const sel = window.getSelection();
                        sel.removeAllRanges();
                        sel.addRange(range);
                        document.dispatchEvent(new Event('selectionchange'));
                        return true;
                    }
                }
                return false;
            })()`);
            expect(ok).toBe(true);
            await Bun.sleep(80);
        };

        const pillState = () => tab.evaluate(`(() => {
            const pill = document.querySelector('[data-selection-pill]');
            const open = !!pill && (pill.matches(':popover-open') || pill.hasAttribute('data-open'));
            if (!open) return { open: false, overflow: document.documentElement.scrollWidth > window.innerWidth };
            const r = pill.getBoundingClientRect();
            const qBtn = pill.querySelector('[data-selection-action="quote"]');
            const sBtn = pill.querySelector('[data-selection-action="side"]');
            const qr = qBtn.getBoundingClientRect();
            const sr = sBtn.getBoundingClientRect();
            return {
                open: true,
                quoteText: qBtn.textContent.trim(),
                sideText: sBtn.textContent.trim(),
                inside: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight,
                overflow: document.documentElement.scrollWidth > window.innerWidth,
                quoteCenter: [Math.round(qr.left + qr.width / 2), Math.round(qr.top + qr.height / 2)],
                sideCenter: [Math.round(sr.left + sr.width / 2), Math.round(sr.top + sr.height / 2)],
            };
        })()`);

        const clickAt = async ([x, y]: number[]) => {
            for (const type of ["mousePressed", "mouseReleased"]) {
                await tab.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
            }
        };

        // 1. Selecting inside [data-no-copy] (timestamp) must not reveal the pill.
        const selectedNoCopy = await tab.evaluate(`(() => {
            const el = document.querySelector('#m-${m1.idx} [data-no-copy]');
            if (!el) return false;
            const range = document.createRange();
            range.selectNodeContents(el);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
            document.dispatchEvent(new Event('selectionchange'));
            return true;
        })()`);
        expect(selectedNoCopy).toBe(true);
        await Bun.sleep(80);
        expect((await pillState()).open).toBe(false);

        // 2. Selecting text in assistant message reveals [ Quote ⌘L | Side Question ⌘E ] within viewport.
        await selectPhrase(`#m-${m1.idx} .w-msg-text`, "deterministic sliding window");
        const shown = await pillState();
        expect(shown.open).toBe(true);
        expect(shown.inside).toBe(true);
        expect(shown.overflow).toBe(false);
        expect(shown.quoteText).toContain("Quote");
        expect(shown.quoteText).toContain(expectedQuoteKey);
        expect(shown.sideText).toContain("Side Question");
        expect(shown.sideText).toContain(expectedSideKey);

        // Escape dismisses the pill cleanly.
        await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        await tab.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        await Bun.sleep(60);
        expect((await pillState()).open).toBe(false);

        // 3. Re-select and click Quote -> inserts formatted blockquote into #input and focuses it.
        await selectPhrase(`#m-${m1.idx} .w-msg-text`, "deterministic sliding window");
        const beforeQuote = await pillState();
        expect(beforeQuote.open).toBe(true);
        await clickAt(beforeQuote.quoteCenter);
        await Bun.sleep(80);
        const afterClickQuote = await tab.evaluate(`(() => {
            const input = document.getElementById('input');
            return {
                value: input.value,
                focused: document.activeElement === input,
                caretAtEnd: input.selectionStart === input.value.length && input.selectionEnd === input.value.length,
                selCollapsed: !!window.getSelection()?.isCollapsed,
            };
        })()`);
        expect(afterClickQuote.value).toBe(`> deterministic sliding window\n> — [#m-${m1.idx}](#m-${m1.idx})\n\n`);
        expect(afterClickQuote.focused).toBe(true);
        expect(afterClickQuote.caretAtEnd).toBe(true);
        expect(afterClickQuote.selCollapsed).toBe(true);
        expect((await pillState()).open).toBe(false);

        // 4. Select another phrase and press Mod+L -> appends second blockquote and focuses #input.
        await selectPhrase(`#m-${m1.idx} .w-msg-text`, "Eviction runs before each write.");
        for (const type of ["rawKeyDown", "keyUp"]) {
            await tab.send("Input.dispatchKeyEvent", { type, key: "l", code: "KeyL", windowsVirtualKeyCode: 76, modifiers: modMask });
        }
        await Bun.sleep(80);
        const afterKeyQuote = await tab.evaluate(`({ value: document.getElementById('input').value, focused: document.activeElement?.id === 'input' })`);
        expect(afterKeyQuote.focused).toBe(true);
        expect(afterKeyQuote.value).toBe(
            `> deterministic sliding window\n> — [#m-${m1.idx}](#m-${m1.idx})\n\n> Eviction runs before each write.\n> — [#m-${m1.idx}](#m-${m1.idx})\n\n`,
        );

        // Clear composer before side question checks.
        await tab.evaluate("(() => { const i = document.getElementById('input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()");

        // 5. Select text and click Side Question -> opens side chat in canvas with pre-filled quote, parent untouched.
        await selectPhrase(`#m-${m1.idx} .w-msg-text`, "deterministic sliding window");
        const beforeSide = await pillState();
        expect(beforeSide.open).toBe(true);
        await clickAt(beforeSide.sideCenter);

        let canvas1: any = null;
        for (let i = 0; i < 80; i++) {
            canvas1 = await tab.evaluate(`(() => {
                const root = document.querySelector('[data-canvas-agent]');
                const frame = root?.querySelector('iframe[data-side-chat-frame]');
                let sideInput = null;
                try { sideInput = frame?.contentDocument?.getElementById('input')?.value ?? null; } catch {}
                return {
                    open: !!root?.hasAttribute('data-canvas-open'),
                    tabs: root?.querySelectorAll('[data-canvas-tab]').length ?? 0,
                    sideAgentId: frame?.getAttribute('data-side-chat-frame') ?? null,
                    sideInput,
                    parentMsgCount: document.querySelectorAll('#messages .w-msg').length,
                    overflow: document.documentElement.scrollWidth > window.innerWidth,
                };
            })()`);
            if (canvas1?.open && canvas1.tabs === 1 && canvas1.sideInput?.includes("deterministic sliding window")) break;
            await Bun.sleep(100);
        }
        expect(canvas1.open).toBe(true);
        expect(canvas1.tabs).toBe(1);
        expect(canvas1.sideAgentId).toBeTruthy();
        expect(canvas1.sideInput).toBe(`> deterministic sliding window\n> — [#m-${m1.idx}](#m-${m1.idx})\n\n`);
        expect(canvas1.parentMsgCount).toBe(2);
        expect(canvas1.overflow).toBe(false);

        // 6. Select text and press Mod+E -> opens a second side chat tab in canvas, parent still untouched.
        await selectPhrase(`#m-${m1.idx} .w-msg-text`, "Eviction runs before each write.");
        for (const type of ["rawKeyDown", "keyUp"]) {
            await tab.send("Input.dispatchKeyEvent", { type, key: "e", code: "KeyE", windowsVirtualKeyCode: 69, modifiers: modMask });
        }
        let canvas2: any = null;
        for (let i = 0; i < 80; i++) {
            canvas2 = await tab.evaluate(`(() => {
                const root = document.querySelector('[data-canvas-agent]');
                const frame = root?.querySelector('iframe[data-side-chat-frame]');
                let sideInput = null;
                try { sideInput = frame?.contentDocument?.getElementById('input')?.value ?? null; } catch {}
                return {
                    open: !!root?.hasAttribute('data-canvas-open'),
                    tabs: root?.querySelectorAll('[data-canvas-tab]').length ?? 0,
                    sideAgentId: frame?.getAttribute('data-side-chat-frame') ?? null,
                    sideInput,
                    parentMsgCount: document.querySelectorAll('#messages .w-msg').length,
                    overflow: document.documentElement.scrollWidth > window.innerWidth,
                };
            })()`);
            if (canvas2?.open && canvas2.tabs === 2 && canvas2.sideInput?.includes("Eviction runs before each write.")) break;
            await Bun.sleep(100);
        }
        expect(canvas2.open).toBe(true);
        expect(canvas2.tabs).toBe(2);
        expect(canvas2.sideAgentId).toBeTruthy();
        expect(canvas2.sideAgentId).not.toBe(canvas1.sideAgentId);
        expect(canvas2.sideInput).toBe(`> Eviction runs before each write.\n> — [#m-${m1.idx}](#m-${m1.idx})\n\n`);
        expect(canvas2.parentMsgCount).toBe(2);
        expect(canvas2.overflow).toBe(false);

        // 7. Regression: selectingInMessages must recover after dragstart and window blur without mouseup,
        //    and padding mousedown inside #messages suppresses mid-drag selectionchange until finished.
        await selectPhrase(`#m-${m1.idx} .w-msg-text`, "deterministic sliding window");
        expect((await pillState()).open).toBe(true);

        // Simulate mousedown on selected text followed by native HTML5 dragstart (no mouseup).
        await tab.evaluate(`(() => {
            const target = document.querySelector('#m-${m1.idx} .w-msg-text');
            target.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));
            target.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
        })()`);
        await Bun.sleep(80);
        await selectPhrase(`#m-${m1.idx} .w-msg-text`, "Eviction runs before each write.");
        expect((await pillState()).open).toBe(true);

        // Simulate mousedown on #messages padding (outside .w-msg): suppresses mid-drag selectionchange,
        // then recovers on window blur (e.g. pointer released over adjacent iframe).
        await tab.evaluate(`(() => {
            const messages = document.getElementById('messages');
            messages.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));
        })()`);
        await selectPhrase(`#m-${m1.idx} .w-msg-text`, "deterministic sliding window");
        expect((await pillState()).open).toBe(false);
        await tab.evaluate("window.dispatchEvent(new Event('blur'))");
        await Bun.sleep(80);
        expect((await pillState()).open).toBe(true);

        // 8. Regression: header [data-chat-panel] popover auto-closes after clicking a $chatcard_sides row.
        const panelOpened = await tab.evaluate(`(() => {
            const panel = document.querySelector('[data-chat-panel]');
            if (!panel) return false;
            panel.showPopover();
            return panel.matches(':popover-open');
        })()`);
        expect(panelOpened).toBe(true);
        let sideRowReady = false;
        for (let i = 0; i < 60; i++) {
            sideRowReady = await tab.evaluate(`!!document.querySelector('[data-chat-panel] [data-chat-id="agent.sides"] button[hx-post]')`);
            if (sideRowReady) break;
            await Bun.sleep(50);
        }
        expect(sideRowReady).toBe(true);
        await tab.evaluate(`document.querySelector('[data-chat-panel] [data-chat-id="agent.sides"] button[hx-post]').click()`);
        let panelClosed = false;
        for (let i = 0; i < 60; i++) {
            panelClosed = await tab.evaluate(`!document.querySelector('[data-chat-panel]')?.matches(':popover-open')`);
            if (panelClosed) break;
            await Bun.sleep(50);
        }
        expect(panelClosed).toBe(true);

        // Parent DB transcript remains untouched (2 messages), and zero browser console errors occurred.
        expect(await ctx.fns.session.getMessages({ id: agent.id })).toHaveLength(2);
        expect(tab.errors).toEqual([]);
    } finally {
        await tab.close();
    }
}, 45_000);
