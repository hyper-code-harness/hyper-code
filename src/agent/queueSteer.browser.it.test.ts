// Real headless Chrome CDP regression test for live Queue + Steer chat UI:
// - Idle agent keeps the clean Send button with no Queue/Steer pills or queue tray;
// - Busy agent displays Queue + Steer + Stop controls;
// - Submitting 2 messages while busy renders both live in the Queue tray ("Queued (2)") above the composer;
// - Removing item #2 updates the tray live to "Queued (1)";
// - Clicking Steer on item #1 promotes it immediately into the transcript and clears the tray;
// - Zero JS console errors, zero uncaught page errors, zero horizontal overflow (scrollWidth <= clientWidth).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import { testChrome } from "../../test/chrome/headless";

const CDP = (await testChrome()) ?? "";
const ctx: any = await mkTestCtx();
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
    await ctx.fns.procs.http.loadRoutes({});
    server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        idleTimeout: 60,
        fetch: (req, srv) => ctx.fns.procs.http.handle({ req, server: srv }),
    });
});
afterAll(() => server?.stop(true));

async function openChat(path: string) {
    const tab: any = await (await fetch(`${CDP}/json/new?about:blank`, { method: "PUT" })).json();
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
    let id = 0;
    const pending = new Map<number, (v: any) => void>();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    ws.onmessage = (e) => {
        const m = JSON.parse(String(e.data));
        if (m.id) pending.get(m.id)?.(m);
        if (m.method === "Runtime.consoleAPICalled" && m.params?.type === "error") {
            consoleErrors.push((m.params.args ?? []).map((a: any) => a.value ?? a.description ?? "").join(" "));
        }
        if (m.method === "Runtime.exceptionThrown") {
            pageErrors.push(String(m.params?.exceptionDetails?.exception?.description ?? m.params?.exceptionDetails?.text ?? "exception"));
        }
    };
    const send = (method: string, params: any = {}) => new Promise<any>((ok) => { pending.set(++id, ok); ws.send(JSON.stringify({ id, method, params })); });
    const evaluate = async (expression: string) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await send("Page.navigate", { url: `http://127.0.0.1:${server.port}${path}` });
    for (let i = 0; i < 200 && !(await evaluate("!!(window.hyperLive && window.__hyperChatControllerInstalled && document.querySelector('#form') && document.querySelector('#input'))")); i++) {
        await Bun.sleep(50);
    }
    // Wait until the SSE EventSource has completed its initial handshake before firing server events.
    for (let i = 0; i < 100 && !(await evaluate("performance.getEntriesByType('resource').some(e => e.name.includes('/procs/events'))")); i++) {
        await Bun.sleep(50);
    }
    await Bun.sleep(400);
    const setViewport = async (width: number, height: number) => {
        await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    };
    const close = async () => { ws.close(); await fetch(`${CDP}/json/close/${tab.id}`).catch(() => null); };
    return { evaluate, setViewport, consoleErrors, pageErrors, close };
}

const until = async (fn: () => Promise<boolean>, ms = 10_000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
        if (await fn()) return true;
        await Bun.sleep(50);
    }
    return false;
};

test.skipIf(!CDP)("busy composer shows Queue + Steer, live tray updates on enqueue/remove/steer with zero errors or overflow", async () => {
    const agent = await ctx.fns.agent.start({ model: "anthropic:claude-opus-4-6", title: "cdp-queue-steer" });
    const page = await openChat(`/agent/${agent.id}`);
    try {
        // 1. Idle state: clean Send button only, no Queue/Steer controls, empty queue tray.
        const idleState = await page.evaluate(`({
            hasSend: !!document.querySelector('#chat-stop-control button.w-send[type="submit"]'),
            hasQueueBtn: !!document.querySelector('#chat-stop-control button[data-action="queue-send"]'),
            hasSteerBtn: !!document.querySelector('#chat-stop-control button[data-action="steer-send"]'),
            trayCount: document.querySelectorAll('[data-queue-item]').length,
            overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        })`);
        expect(idleState).toEqual({
            hasSend: true,
            hasQueueBtn: false,
            hasSteerBtn: false,
            trayCount: 0,
            overflow: false,
        });

        // 2. Mark agent busy and broadcast run-start: compact Queue split-button + Stop appear live.
        await ctx.fns.procs.db.run({
            sql: "UPDATE agents SET run_state = 'running', run_started_at = ? WHERE id = ?",
            params: [Date.now(), agent.id],
        });
        ctx.fns.procs.events.refresh({ topic: `agent:${agent.id}`, reason: "run-start" });

        expect(await until(async () => await page.evaluate(`!!(
            document.querySelector('#chat-stop-control .w-mode-split[data-mode="queue"]')
            && document.querySelector('#chat-stop-control button[data-action="queue-send"]')
            && document.querySelector('#chat-stop-control button[data-action="toggle-follow-up-mode"]')
            && !document.querySelector('#chat-stop-control button[data-action="steer-send"]')
            && document.querySelector('#chat-stop-control button[data-action="stop"]')
        )`))).toBe(true);

        // 3. Submit 2 messages while busy via Enter / Queue submit; both appear live in Queue tray.
        await page.evaluate(`(() => {
            const input = document.querySelector('#input');
            input.focus();
            input.value = 'First queued follow-up';
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
            return true;
        })()`);
        expect(await until(async () => await page.evaluate(`document.querySelectorAll('[data-queue-item]').length === 1 && document.querySelector('#input').value === ''`))).toBe(true);
        // With only 1 queued item, Steer all must NOT render in the header.
        expect(await page.evaluate(`!!document.querySelector('#chat-queue-tray .w-queue-head [data-queue-steer-all]')`)).toBe(false);

        await page.evaluate(`(() => {
            const input = document.querySelector('#input');
            input.focus();
            input.value = 'Second queued follow-up';
            document.querySelector('button[data-action="queue-send"]').click();
            return true;
        })()`);
        expect(await until(async () => await page.evaluate(`document.querySelectorAll('[data-queue-item]').length === 2`))).toBe(true);

        const trayCheck = await page.evaluate(`(() => {
            const tray = document.querySelector('.w-queue-tray');
            const row = document.querySelector('.w-queue-item');
            const textEl = row?.querySelector('.w-queue-text');
            const actsEl = row?.querySelector('.w-queue-actions');
            const steerAllBtn = document.querySelector('#chat-queue-tray .w-queue-head [data-queue-steer-all]');
            const trayRect = tray?.getBoundingClientRect();
            const textRect = textEl?.getBoundingClientRect();
            const actsRect = actsEl?.getBoundingClientRect();
            const trayStyle = tray ? getComputedStyle(tray) : null;
            return {
                ariaLive: document.querySelector('#chat-queue-tray')?.getAttribute('aria-live'),
                listRole: document.querySelector('.w-queue-list')?.getAttribute('role'),
                title: document.querySelector('.w-queue-title')?.textContent?.trim(),
                steerAllLabel: steerAllBtn?.getAttribute('aria-label') ?? null,
                steerAllTitle: steerAllBtn?.getAttribute('title') ?? null,
                items: [...document.querySelectorAll('.w-queue-text')].map(el => el.textContent.trim()),
                hasCardBorder: !!trayStyle && parseFloat(trayStyle.borderTopWidth) >= 1 && parseFloat(trayStyle.borderTopLeftRadius) >= 8,
                actionsRightAligned: !!trayRect && !!textRect && !!actsRect && actsRect.left >= textRect.right && Math.abs(trayRect.right - actsRect.right) <= 24,
                overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
                panelOverflow: document.querySelector('#chat-panel').scrollWidth > document.querySelector('#chat-panel').clientWidth,
            };
        })()`);
        expect(trayCheck).toEqual({
            ariaLive: "polite",
            listRole: "list",
            title: "Queued · 2",
            steerAllLabel: "Steer all 2 queued messages",
            steerAllTitle: "Combine and steer all queued messages now",
            items: ["First queued follow-up", "Second queued follow-up"],
            hasCardBorder: true,
            actionsRightAligned: true,
            overflow: false,
            panelOverflow: false,
        });

        // 3b. Narrow 560px sidebar-desktop viewport: model & effort chips keep full breathing room without truncation.
        const narrow = await openChat(`/agent/${agent.id}?presentation=sidebar&layout=desktop`);
        try {
            await narrow.setViewport(560, 720);
            await Bun.sleep(150);
            const narrowCheck = await narrow.evaluate(`(() => {
                const modelLbl = document.querySelector('[data-chat-part="model"] .w-disclosure-label');
                const effortLbl = document.querySelector('[data-chat-part="effort"] .w-disclosure-label');
                const panel = document.querySelector('#chat-panel');
                return {
                    hasModel: !!modelLbl,
                    modelTrunc: modelLbl ? modelLbl.scrollWidth > modelLbl.clientWidth : true,
                    effortText: effortLbl?.textContent?.trim() ?? null,
                    effortTrunc: effortLbl ? effortLbl.scrollWidth > effortLbl.clientWidth : null,
                    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
                    panelOverflow: panel ? panel.scrollWidth > panel.clientWidth : true,
                };
            })()`);
            expect(narrowCheck.hasModel).toBe(true);
            expect(narrowCheck.modelTrunc).toBe(false);
            if (narrowCheck.effortText) expect(narrowCheck.effortTrunc).toBe(false);
            expect(narrowCheck.overflow).toBe(false);
            expect(narrowCheck.panelOverflow).toBe(false);
            expect(await narrow.evaluate(`!!document.querySelector('#chat-queue-tray .w-queue-head [data-queue-steer-all]')`)).toBe(true);
            await narrow.setViewport(1024, 720);
            await Bun.sleep(100);
            expect(await narrow.evaluate(`document.documentElement.scrollWidth <= document.documentElement.clientWidth && document.querySelector('#chat-panel').scrollWidth <= document.querySelector('#chat-panel').clientWidth`)).toBe(true);
            expect(narrow.consoleErrors).toEqual([]);
            expect(narrow.pageErrors).toEqual([]);
        } finally {
            await narrow.close();
        }

        // 4. Press Alt+ArrowUp to load and edit the last queued message in place; SSE tray swap preserves [data-editing].
        await page.evaluate(`(() => {
            const input = document.querySelector('#input');
            input.focus();
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true, cancelable: true }));
            return true;
        })()`);
        expect(await page.evaluate(`document.querySelector('#input').value`)).toBe("Second queued follow-up");
        ctx.fns.procs.events.refresh({ topic: `agent:${agent.id}`, reason: "tool-run-tail" });
        await Bun.sleep(250);
        expect(await page.evaluate(`document.querySelectorAll('[data-queue-item][data-editing]').length`)).toBe(1);
        await page.evaluate(`(() => {
            const input = document.querySelector('#input');
            input.value = 'Second edited follow-up';
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
            return true;
        })()`);
        expect(await until(async () => await page.evaluate(`[...document.querySelectorAll('.w-queue-text')].map(el => el.textContent.trim()).join('|') === 'First queued follow-up|Second edited follow-up'`))).toBe(true);

        // 5. Remove item #2 via its Remove (x) button -> tray updates live to Queued (1) and hides Steer all.
        await page.evaluate(`document.querySelectorAll('[data-action="queue-remove"]')[1].click(); true`);
        expect(await until(async () => await page.evaluate(`document.querySelectorAll('[data-queue-item]').length === 1`))).toBe(true);
        expect(await page.evaluate(`({
            title: document.querySelector('.w-queue-title')?.textContent?.trim(),
            hasSteerAll: !!document.querySelector('#chat-queue-tray [data-queue-steer-all]'),
            items: [...document.querySelectorAll('.w-queue-text')].map(el => el.textContent.trim()),
        })`)).toEqual({
            title: "Queued · 1",
            hasSteerAll: false,
            items: ["First queued follow-up"],
        });

        // 6. Enqueue one more item, then press Cmd+Shift+Enter to steer the OLDEST queued message immediately.
        await page.evaluate(`(() => {
            const input = document.querySelector('#input');
            input.focus();
            input.value = 'Newer queued item';
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
            return true;
        })()`);
        expect(await until(async () => await page.evaluate(`document.querySelectorAll('[data-queue-item]').length === 2`))).toBe(true);

        await page.evaluate(`(() => {
            const input = document.querySelector('#input');
            input.focus();
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, shiftKey: true, bubbles: true, cancelable: true }));
            return true;
        })()`);
        expect(await until(async () => await page.evaluate(`document.querySelectorAll('[data-queue-item]').length === 1 && document.querySelector('#messages')?.textContent?.includes('First queued follow-up')`))).toBe(true);
        expect(await page.evaluate(`document.querySelector('.w-queue-text')?.textContent?.trim()`)).toBe("Newer queued item");

        const steeredCaption = await page.evaluate(`document.querySelector('#messages .w-msg-caption')?.textContent?.trim()`);
        expect(steeredCaption).toBe("steered");

        // 7. Click Steer on remaining item -> clears tray live and appends steered message.
        await page.evaluate(`document.querySelector('[data-action="queue-steer"]').click(); true`);
        expect(await until(async () => await page.evaluate(`document.querySelectorAll('[data-queue-item]').length === 0`))).toBe(true);
        expect(await until(async () => await page.evaluate(`document.querySelector('#messages')?.textContent?.includes('Newer queued item')`))).toBe(true);

        // 8. Cmd+Enter while busy (default=queue) performs opposite action (steers directly).
        await page.evaluate(`(() => {
            const input = document.querySelector('#input');
            input.focus();
            input.value = 'Direct Cmd+Enter steer';
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }));
            return true;
        })()`);
        expect(await until(async () => await page.evaluate(`document.querySelector('#messages')?.textContent?.includes('Direct Cmd+Enter steer')`))).toBe(true);
        expect(await page.evaluate(`document.querySelectorAll('[data-queue-item]').length`)).toBe(0);

        // 9. Toggle default follow-up mode to Steer -> Cmd+Enter now performs opposite action (queues!).
        await page.evaluate(`document.querySelector('[data-action="toggle-follow-up-mode"]').click(); true`);
        expect(await until(async () => await page.evaluate(`document.querySelector('#chat-stop-control button[data-default-mode]')?.dataset.defaultMode === 'steer'`))).toBe(true);

        await page.evaluate(`(() => {
            const input = document.querySelector('#input');
            input.focus();
            input.value = 'Cmd+Enter opposite queues when default is steer';
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }));
            return true;
        })()`);
        expect(await until(async () => await page.evaluate(`document.querySelector('.w-queue-text')?.textContent?.trim() === 'Cmd+Enter opposite queues when default is steer'`))).toBe(true);

        // 10. Edit that queued item and press Enter (default=steer) -> edits in place and steers cleanly without leaving it queued.
        await page.evaluate(`(() => {
            const input = document.querySelector('#input');
            input.focus();
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true, cancelable: true }));
            return true;
        })()`);
        expect(await page.evaluate(`document.querySelector('#input').value`)).toBe("Cmd+Enter opposite queues when default is steer");
        await page.evaluate(`(() => {
            const input = document.querySelector('#input');
            input.value = 'Edited then steered in place';
            document.querySelector('#chat-stop-control button[data-action="steer-send"]').click();
            return true;
        })()`);
        expect(await until(async () => await page.evaluate(`document.querySelectorAll('[data-queue-item]').length === 0 && document.querySelector('#messages')?.textContent?.includes('Edited then steered in place')`))).toBe(true);

        // 11. Enqueue 3 items (Cmd+Enter while default=steer), edit item #3 in place, then click Steer all ->
        // saves active edit, clears editing state, combines all 3 in FIFO order with \n\n, clears tray live.
        const steerAllMsgs = ["Steer all alpha", "Steer all beta", "Steer all gamma"];
        for (let i = 0; i < steerAllMsgs.length; i++) {
            const msg = steerAllMsgs[i]!;
            await page.evaluate(`(() => {
                const input = document.querySelector('#input');
                input.focus();
                input.value = ${JSON.stringify(msg)};
                input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }));
                return true;
            })()`);
            expect(await until(async () => await page.evaluate(`document.querySelectorAll('[data-queue-item]').length === ${i + 1} && document.querySelector('#input').value === ''`))).toBe(true);
        }
        expect(await until(async () => await page.evaluate(`document.querySelector('#chat-queue-tray [data-queue-steer-all]')?.getAttribute('aria-label') === 'Steer all 3 queued messages'`))).toBe(true);

        await page.evaluate(`(() => {
            const input = document.querySelector('#input');
            input.focus();
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true, cancelable: true }));
            input.value = 'Steer all gamma edited';
            return true;
        })()`);
        expect(await page.evaluate(`document.querySelector('#form')?.dataset?.editingQueue ? true : false`)).toBe(true);

        await page.evaluate(`document.querySelector('#chat-queue-tray [data-queue-steer-all]').click(); true`);
        expect(await until(async () => await page.evaluate(`document.querySelectorAll('[data-queue-item]').length === 0 && document.querySelector('#input').value === '' && !document.querySelector('#form')?.dataset?.editingQueue`))).toBe(true);
        expect(await until(async () => await page.evaluate(`(() => {
            const text = document.querySelector('#messages')?.textContent || '';
            return text.includes('Steer all alpha') && text.includes('Steer all beta') && text.includes('Steer all gamma edited') && text.includes('steered (3 queued)');
        })()`))).toBe(true);

        const finalOverflow = await page.evaluate(`document.documentElement.scrollWidth > document.documentElement.clientWidth`);
        expect(finalOverflow).toBe(false);
        expect(page.consoleErrors).toEqual([]);
        expect(page.pageErrors).toEqual([]);
    } finally {
        await page.close();
    }
}, 45_000);
