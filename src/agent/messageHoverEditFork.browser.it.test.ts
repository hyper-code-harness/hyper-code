// FUNCTIONAL browser test in disposable headless Chrome against an isolated test Hyper:
// verifies hover reveal of Copy (user + assistant) and Edit (user only), clipboard copy
// with exact markdown source and live-region confirmation, inline edit validation + cancel +
// fork creation, smooth #main branch switching (< 1 / 2 > <-> < 2 / 2 >), and zero console errors.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import { hasTestChrome, requireHeadlessChrome, type HeadlessChrome } from "../../test/chrome/headless";

let chrome: HeadlessChrome | undefined;
let server: ReturnType<typeof Bun.serve> | undefined;
let ctx: any;
let origId = "";

beforeAll(async () => {
    if (!hasTestChrome()) return;
    chrome = await requireHeadlessChrome();
    ctx = await mkTestCtx();
    await ctx.fns.procs.http.loadRoutes({});
    (ctx.state.procs as any).stylesBootRebuild = true;
    const agent = await ctx.fns.agent.start({ model: "mock:test", title: "Hover edit fork browser test" });
    origId = agent.id;
    await ctx.fns.session.appendUserMessage({ id: origId, text: "First prompt" });
    const a1 = await ctx.fns.session.appendAssistantMessage({ id: origId, msg: { content: "**Bold** reply with `code`" } });
    await ctx.fns.session.appendAssistantEvent({ id: origId, payload: { text: "**Bold** reply with `code`", messageIdx: a1.idx } });
    await ctx.fns.session.appendUserMessage({ id: origId, text: "Original second prompt" });
    const a3 = await ctx.fns.session.appendAssistantMessage({ id: origId, msg: { content: "Second reply" } });
    await ctx.fns.session.appendAssistantEvent({ id: origId, payload: { text: "Second reply", messageIdx: a3.idx } });
    await ctx.fns.session.appendToolCallEvent({ id: origId, payload: { name: "eval", args: { code: "1 + 1" }, result: "2", isError: false, thinkMs: 2000 } });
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
    const consoleErrors: string[] = [];
    ws.onmessage = e => {
        const m = JSON.parse(String(e.data));
        if (m.method === "Runtime.consoleAPICalled" && m.params?.type === "error") {
            consoleErrors.push((m.params.args ?? []).map((a: any) => a.value ?? a.description ?? "").join(" "));
        }
        if (m.method === "Runtime.exceptionThrown") {
            consoleErrors.push(m.params?.exceptionDetails?.exception?.description ?? m.params?.exceptionDetails?.text ?? "exception");
        }
        pending.get(m.id)?.(m);
    };
    const send = (method: string, params: Record<string, unknown> = {}) => new Promise<any>(ok => {
        pending.set(++id, m => ok(m.result));
        ws.send(JSON.stringify({ id, method, params }));
    });
    await send("Runtime.enable");
    await send("Page.enable");
    const evaluate = async (expression: string) => {
        const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
        return r?.result?.value;
    };
    const hoverCenter = async (selector: string) => {
        const rect = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        if (!rect) throw new Error(`missing selector: ${selector}`);
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x, y: rect.y });
        await Bun.sleep(120);
    };
    const close = async () => { ws.close(); await fetch(`${chrome!.url}/json/close/${tab.id}`).catch(() => null); };
    return { send, evaluate, hoverCenter, consoleErrors, close };
}

test.skipIf(!hasTestChrome())("hover actions, clipboard copy, inline edit-fork, and branch switcher (< 1/2 > <-> < 2/2 >)", async () => {
    const tab = await openTab(`http://127.0.0.1:${server!.port}/agent/${origId}`);
    try {
        // Wait for chat messages and chat.js controller mount.
        for (let i = 0; i < 80; i++) {
            const ready = await tab.evaluate(`Boolean(document.querySelector('#m-2 [data-msg-edit]') && window.__hyperChatControllerInstalled)`);
            if (ready) break;
            await Bun.sleep(100);
        }

        // Verify presence: Copy on both user & assistant, Edit on user only.
        const presence = await tab.evaluate(`({
            userCopy: Boolean(document.querySelector('#m-2 [data-msg-copy]')),
            userEdit: Boolean(document.querySelector('#m-2 [data-msg-edit]')),
            assistantCopy: Boolean(document.querySelector('#m-1 [data-msg-copy]')),
            assistantEdit: Boolean(document.querySelector('#m-1 [data-msg-edit]')),
            branchBefore: Boolean(document.querySelector('[data-msg-branch]')),
        })`);
        expect(presence).toEqual({
            userCopy: true,
            userEdit: true,
            assistantCopy: true,
            assistantEdit: false,
            branchBefore: false,
        });

        // Verify hover reveal (opacity 0 -> 1) with zero layout shift on #m-2 and #m-1.
        const beforeHover = await tab.evaluate(`(() => {
            const body = document.querySelector('#m-2 .w-msg-body').getBoundingClientRect();
            const actions = getComputedStyle(document.querySelector('#m-2 .w-msg-actions')).opacity;
            return { top: body.top, height: body.height, opacity: Number(actions) };
        })()`);
        expect(beforeHover.opacity).toBe(0);

        await tab.hoverCenter("#m-2 .w-msg-body");
        const onHoverUser = await tab.evaluate(`(() => {
            const body = document.querySelector('#m-2 .w-msg-body').getBoundingClientRect();
            const actions = getComputedStyle(document.querySelector('#m-2 .w-msg-actions')).opacity;
            return { top: body.top, height: body.height, opacity: Number(actions) };
        })()`);
        expect(onHoverUser.opacity).toBe(1);
        expect(Math.abs(onHoverUser.height - beforeHover.height)).toBeLessThan(0.5);

        await tab.hoverCenter("#m-1 .w-msg-body");
        const onHoverAssistant = await tab.evaluate(`Number(getComputedStyle(document.querySelector('#m-1 .w-msg-actions')).opacity)`);
        expect(onHoverAssistant).toBe(1);

        // Verify exact visual parity between .w-msg-actions and adjacent .w-tool-group ([brain | {}]).
        const pillParity = await tab.evaluate(`(() => {
            const pick = (groupSel, cellSel, iconSel) => {
                const g = document.querySelector(groupSel);
                const c = document.querySelector(cellSel);
                const i = document.querySelector(iconSel);
                const gs = getComputedStyle(g), cs = getComputedStyle(c), is = getComputedStyle(i);
                const gr = g.getBoundingClientRect(), cr = c.getBoundingClientRect();
                return {
                    groupH: Math.round(gr.height),
                    borderW: gs.borderTopWidth,
                    borderColor: gs.borderTopColor,
                    radius: gs.borderTopLeftRadius,
                    bg: gs.backgroundColor,
                    cellH: Math.round(cr.height),
                    cellW: Math.round(cr.width),
                    color: cs.color,
                    iconSize: is.fontSize,
                };
            };
            const editCell = document.querySelector('#m-2 [data-msg-edit]');
            const editStyle = getComputedStyle(editCell);
            return {
                tool: pick('.w-tool-group', '.w-tool', '.w-tool .w-icon'),
                actions: pick('#m-2 .w-msg-actions', '#m-2 [data-msg-copy]', '#m-2 [data-msg-copy] .ph-copy'),
                dividerW: editStyle.borderLeftWidth,
                dividerColor: editStyle.borderLeftColor,
            };
        })()`);
        expect(pillParity.actions).toEqual(pillParity.tool);
        expect(pillParity.dividerW).toBe(pillParity.tool.borderW);
        expect(pillParity.dividerColor).toBe(pillParity.tool.borderColor);

        // Spy on navigator.clipboard.writeText and click Copy on assistant message #m-1.
        await tab.evaluate(`(() => {
            window.__copied = [];
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value: { writeText: async (text) => { window.__copied.push(text); } },
            });
            document.querySelector('#m-1 [data-msg-copy]').click();
        })()`);
        await Bun.sleep(150);
        const copyCheck = await tab.evaluate(`({
            copied: window.__copied,
            hasDataCopied: document.querySelector('#m-1 [data-msg-copy]')?.hasAttribute('data-copied'),
            liveText: document.querySelector('#m-1 .w-msg-copy-tip')?.textContent?.trim(),
        })`);
        expect(copyCheck).toEqual({
            copied: ["**Bold** reply with `code`"],
            hasDataCopied: true,
            liveText: "Copied",
        });

        // Click Edit on #m-2: opens inline form prefilled with exact user text.
        await tab.evaluate(`document.querySelector('#m-2 [data-msg-edit]').click()`);
        const editorOpen = await tab.evaluate(`({
            exists: Boolean(document.querySelector('#m-2 [data-msg-editor]')),
            value: document.querySelector('#m-2 [data-msg-editor] textarea')?.value,
            focused: document.activeElement === document.querySelector('#m-2 [data-msg-editor] textarea'),
        })`);
        expect(editorOpen).toEqual({
            exists: true,
            value: "Original second prompt",
            focused: true,
        });

        // Blank text is rejected inline with role="alert" and aria-invalid="true".
        await tab.evaluate(`(() => {
            const ta = document.querySelector('#m-2 [data-msg-editor] textarea');
            ta.value = '   ';
            document.querySelector('#m-2 [data-msg-edit-save]').click();
        })()`);
        await Bun.sleep(100);
        const blankError = await tab.evaluate(`({
            invalid: document.querySelector('#m-2 [data-msg-editor] textarea')?.getAttribute('aria-invalid'),
            err: document.querySelector('#m-2 .w-msg-editor-error')?.textContent,
            path: location.pathname,
        })`);
        expect(blankError).toEqual({
            invalid: "true",
            err: "Message cannot be empty",
            path: `/agent/${origId}`,
        });

        // Pressing Escape cancels cleanly and restores original bubble.
        await tab.evaluate(`document.querySelector('#m-2 [data-msg-editor] textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
        expect(await tab.evaluate(`Boolean(document.querySelector('#m-2 [data-msg-editor]'))`)).toBe(false);

        // Re-open Edit, enter replacement text, and submit via Save & fork.
        await tab.evaluate(`(() => {
            document.querySelector('#m-2 [data-msg-edit]').click();
            const ta = document.querySelector('#m-2 [data-msg-editor] textarea');
            ta.value = 'Edited second prompt';
            ta.dispatchEvent(new Event('input', { bubbles: true }));
            document.querySelector('#m-2 [data-msg-edit-save]').click();
        })()`);

        // Wait for smooth navigation to the forked session.
        let forkPath = "";
        for (let i = 0; i < 80; i++) {
            const p = await tab.evaluate(`location.pathname`);
            const text = await tab.evaluate(`document.querySelector('#m-2 .w-msg-text')?.textContent || ''`);
            if (p && p !== `/agent/${origId}` && text.includes("Edited second prompt")) {
                forkPath = p;
                break;
            }
            await Bun.sleep(100);
        }
        expect(forkPath).toMatch(/^\/agent\/.+$/);
        expect(forkPath).not.toBe(`/agent/${origId}`);

        const forkView = await tab.evaluate(`({
            m0: document.querySelector('#m-0 .w-msg-text')?.textContent?.includes('First prompt'),
            m1: document.querySelector('#m-1 .w-msg-text')?.textContent,
            m2: document.querySelector('#m-2 .w-msg-text')?.textContent?.includes('Edited second prompt'),
            m3Exists: Boolean(document.querySelector('#m-3')),
            branchCount: document.querySelector('#m-2 [data-msg-branch-count]')?.textContent?.trim(),
            prevHref: document.querySelector('#m-2 [data-branch-dir="prev"]')?.getAttribute('href'),
            nextDisabled: document.querySelector('#m-2 [data-branch-dir="next"]')?.getAttribute('aria-disabled'),
        })`);
        expect(forkView).toMatchObject({
            m0: true,
            m2: true,
            m3Exists: false,
            branchCount: "2 / 2",
            prevHref: `/agent/${origId}`,
            nextDisabled: "true",
        });
        expect(forkView.m1).toContain("Bold");
        expect(forkView.m1).toContain("reply with");
        expect(forkView.m1).toContain("code");

        // Click Previous (<) to switch smoothly to the original session (1 / 2).
        await tab.evaluate(`document.querySelector('#m-2 [data-branch-dir="prev"]').click()`);
        for (let i = 0; i < 80; i++) {
            const p = await tab.evaluate(`location.pathname`);
            const cnt = await tab.evaluate(`document.querySelector('#m-2 [data-msg-branch-count]')?.textContent?.trim()`);
            if (p === `/agent/${origId}` && cnt === "1 / 2") break;
            await Bun.sleep(100);
        }
        const origView = await tab.evaluate(`({
            path: location.pathname,
            m2: document.querySelector('#m-2 .w-msg-text')?.textContent?.includes('Original second prompt'),
            m3: document.querySelector('#m-3 .w-msg-text')?.textContent?.includes('Second reply'),
            branchCount: document.querySelector('#m-2 [data-msg-branch-count]')?.textContent?.trim(),
            prevDisabled: document.querySelector('#m-2 [data-branch-dir="prev"]')?.getAttribute('aria-disabled'),
            nextHref: document.querySelector('#m-2 [data-branch-dir="next"]')?.getAttribute('href'),
        })`);
        expect(origView).toEqual({
            path: `/agent/${origId}`,
            m2: true,
            m3: true,
            branchCount: "1 / 2",
            prevDisabled: "true",
            nextHref: forkPath,
        });

        // Verify .w-msg-branch pill matches .w-tool-group height, border, radius, surface, and icon size,
        // and stays in normal flow above #m-3 without overlapping it.
        const branchParity = await tab.evaluate(`(() => {
            const tg = document.querySelector('.w-tool-group');
            const bg = document.querySelector('#m-2 .w-msg-branch');
            const foot = document.querySelector('#m-2 .w-msg-foot');
            const m3 = document.querySelector('#m-3');
            const bi = document.querySelector('#m-2 .w-msg-branch-btn .w-icon');
            const ti = document.querySelector('.w-tool .w-icon');
            const tgs = getComputedStyle(tg), bgs = getComputedStyle(bg);
            return {
                tool: { h: Math.round(tg.getBoundingClientRect().height), borderW: tgs.borderTopWidth, borderColor: tgs.borderTopColor, radius: tgs.borderTopLeftRadius, bg: tgs.backgroundColor, iconSize: getComputedStyle(ti).fontSize },
                branch: { h: Math.round(bg.getBoundingClientRect().height), borderW: bgs.borderTopWidth, borderColor: bgs.borderTopColor, radius: bgs.borderTopLeftRadius, bg: bgs.backgroundColor, iconSize: getComputedStyle(bi).fontSize },
                footPosition: getComputedStyle(foot).position,
                footAboveM3: foot.getBoundingClientRect().bottom <= m3.getBoundingClientRect().top + 0.5,
            };
        })()`);
        expect(branchParity.branch).toEqual(branchParity.tool);
        expect(branchParity.footPosition).toBe("static");
        expect(branchParity.footAboveM3).toBe(true);

        // Click Next (>) to switch smoothly back to the forked session (2 / 2).
        await tab.evaluate(`document.querySelector('#m-2 [data-branch-dir="next"]').click()`);
        for (let i = 0; i < 80; i++) {
            const p = await tab.evaluate(`location.pathname`);
            const cnt = await tab.evaluate(`document.querySelector('#m-2 [data-msg-branch-count]')?.textContent?.trim()`);
            if (p === forkPath && cnt === "2 / 2") break;
            await Bun.sleep(100);
        }
        expect(await tab.evaluate(`location.pathname`)).toBe(forkPath);
        expect(await tab.evaluate(`document.querySelector('#m-2 [data-msg-branch-count]')?.textContent?.trim()`)).toBe("2 / 2");
        expect(await tab.evaluate(`document.querySelector('#m-2 .w-msg-text')?.textContent?.includes('Edited second prompt')`)).toBe(true);

        // Zero JS console errors or uncaught exceptions.
        expect(tab.consoleErrors).toEqual([]);
    } finally {
        await tab.close();
    }
}, 60_000);

test.skipIf(!hasTestChrome())("consecutive user bubbles without branches keep tight idle spacing and clickable hover overlay", async () => {
    const pairAgent = await ctx.fns.agent.start({ model: "mock:test", title: "Consecutive user bubbles spacing test" });
    await ctx.fns.session.appendUserMessage({ id: pairAgent.id, text: "First quick message" });
    await ctx.fns.session.appendUserMessage({ id: pairAgent.id, text: "Second quick message" });

    const tab = await openTab(`http://127.0.0.1:${server!.port}/agent/${pairAgent.id}`);
    try {
        for (let i = 0; i < 80; i++) {
            const ready = await tab.evaluate(`Boolean(document.querySelector('#m-0 .w-msg-body') && document.querySelector('#m-1 .w-msg-body'))`);
            if (ready) break;
            await Bun.sleep(100);
        }

        const idle = await tab.evaluate(`(() => {
            const m0 = document.querySelector('#m-0');
            const m1 = document.querySelector('#m-1');
            const b0 = m0.querySelector('.w-msg-body').getBoundingClientRect();
            const b1 = m1.querySelector('.w-msg-body').getBoundingClientRect();
            const r0 = m0.getBoundingClientRect();
            const foot0 = m0.querySelector('.w-msg-foot');
            return {
                bodyGap: b1.top - b0.bottom,
                msgExtraHeight: r0.height - b0.height,
                footPosition: getComputedStyle(foot0).position,
                footPointerEvents: getComputedStyle(foot0).pointerEvents,
                m1Top: b1.top,
            };
        })()`);
        expect(idle.bodyGap).toBeGreaterThanOrEqual(4);
        expect(idle.bodyGap).toBeLessThanOrEqual(14);
        expect(Math.abs(idle.msgExtraHeight)).toBeLessThan(1);
        expect(idle.footPosition).toBe("absolute");
        expect(idle.footPointerEvents).toBe("none");

        // Hovering #m-0 reveals its overlay pill above #m-1 with zero layout shift and unobstructed hit testing.
        await tab.hoverCenter("#m-0 .w-msg-body");
        const hovered = await tab.evaluate(`(() => {
            const m1 = document.querySelector('#m-1 .w-msg-body').getBoundingClientRect();
            const actions = document.querySelector('#m-0 .w-msg-actions');
            const copyBtn = document.querySelector('#m-0 [data-msg-copy]');
            const cr = copyBtn.getBoundingClientRect();
            const hit = document.elementFromPoint(cr.left + cr.width / 2, cr.top + cr.height / 2);
            return {
                opacity: Number(getComputedStyle(actions).opacity),
                m1Top: m1.top,
                copyHit: Boolean(hit && copyBtn.contains(hit)),
            };
        })()`);
        expect(hovered.opacity).toBe(1);
        expect(Math.abs(hovered.m1Top - idle.m1Top)).toBeLessThan(0.5);
        expect(hovered.copyHit).toBe(true);

        // Hovering the very last message at the bottom of a scrolling #messages container keeps its overlay bar unclipped.
        const tallAgent = await ctx.fns.agent.start({ model: "mock:test", title: "Bottom hover bar clipping test" });
        for (let i = 0; i < 16; i++) {
            await ctx.fns.session.appendUserMessage({ id: tallAgent.id, text: `Turn ${i}: ${"line ".repeat(18)}` });
        }
        const tallTab = await openTab(`http://127.0.0.1:${server!.port}/agent/${tallAgent.id}`);
        try {
            for (let i = 0; i < 80; i++) {
                const ready = await tallTab.evaluate(`Boolean(document.querySelector('#m-15 .w-msg-body'))`);
                if (ready) break;
                await Bun.sleep(100);
            }
            const scrollReady = await tallTab.evaluate(`(() => {
                const sc = document.querySelector('#messages');
                sc.scrollTop = sc.scrollHeight;
                return {
                    overflows: sc.scrollHeight > sc.clientHeight,
                };
            })()`);
            expect(scrollReady.overflows).toBe(true);

            await tallTab.hoverCenter("#m-15 .w-msg-body");
            const lastHovered = await tallTab.evaluate(`(() => {
                const sc = document.querySelector('#messages');
                sc.scrollTop = sc.scrollHeight;
                const scRect = sc.getBoundingClientRect();
                const actions = document.querySelector('#m-15 .w-msg-actions').getBoundingClientRect();
                const copyBtn = document.querySelector('#m-15 [data-msg-copy]');
                const cr = copyBtn.getBoundingClientRect();
                const hit = document.elementFromPoint(cr.left + cr.width / 2, cr.top + cr.height / 2);
                return {
                    opacity: Number(getComputedStyle(document.querySelector('#m-15 .w-msg-actions')).opacity),
                    withinBottom: actions.bottom <= scRect.bottom + 0.5,
                    copyHit: Boolean(hit && copyBtn.contains(hit)),
                };
            })()`);
            expect(lastHovered).toEqual({ opacity: 1, withinBottom: true, copyHit: true });
            expect(tallTab.consoleErrors).toEqual([]);
        } finally {
            await tallTab.close();
        }
        expect(tab.consoleErrors).toEqual([]);
    } finally {
        await tab.close();
    }
}, 60_000);
