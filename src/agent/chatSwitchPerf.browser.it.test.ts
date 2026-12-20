// Headless Chrome CDP regression test for chat-switch performance, bounded initial rendering,
// IntersectionObserver upward lazy-loading with scroll-anchor preservation, content-visibility: auto,
// and #m-<idx> deep-linking across older pages.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import { hasTestChrome, requireHeadlessChrome, type HeadlessChrome } from "../../test/chrome/headless";

let chrome: HeadlessChrome | undefined;
let server: ReturnType<typeof Bun.serve> | undefined;
let ctx: any;
let smallId = "";
let largeId = "";

beforeAll(async () => {
    if (!hasTestChrome()) return;
    chrome = await requireHeadlessChrome();
    ctx = await mkTestCtx();
    await ctx.fns.procs.http.loadRoutes({});
    (ctx.state.procs as any).stylesBootRebuild = true;

    const small = await ctx.fns.agent.start({ model: "mock:test", title: "Perf Small" });
    smallId = small.id;
    await ctx.fns.session.appendEvent({ id: smallId, event: { type: "user", text: "hello small" } });
    await ctx.fns.session.appendEvent({ id: smallId, event: { type: "assistant", text: "hi from small" } });

    const large = await ctx.fns.agent.start({ model: "mock:test", title: "Perf Large 250" });
    largeId = large.id;
    for (let i = 0; i < 62; i++) {
        await ctx.fns.session.appendEvent({ id: largeId, event: { type: "user", text: `User turn ${i}: inspect module ${i}.` } });
        await ctx.fns.session.appendEvent({ id: largeId, event: { type: "tool_call", name: "bash", args: { cmd: `echo ${i}` }, result: `out ${i}` } });
        await ctx.fns.session.appendEvent({ id: largeId, event: { type: "tool_call", name: "read", args: { path: `src/m${i}.ts` }, result: `export const x = ${i};` } });
        await ctx.fns.session.appendEvent({
            id: largeId,
            event: { type: "assistant", text: `### Step ${i}\n\nChecked \`m${i}.ts\`.\n\n\`\`\`ts\nexport function f${i}(n: number) { return n + ${i}; }\n\`\`\`` },
        });
    }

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
    let cid = 0;
    const pending = new Map<number, (v: any) => void>();
    ws.onmessage = e => {
        const m = JSON.parse(String(e.data));
        if (m.id && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); }
    };
    const evaluate = (expression: string) => new Promise<any>(ok => {
        const myId = ++cid;
        const timer = setTimeout(() => { pending.delete(myId); ok(null); }, 4000);
        pending.set(myId, m => { clearTimeout(timer); ok(m.result?.result?.value ?? null); });
        ws.send(JSON.stringify({ id: myId, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
    });
    const close = async () => { ws.close(); await fetch(`${chrome!.url}/json/close/${tab.id}`).catch(() => null); };
    return { evaluate, close };
}

test.skipIf(!hasTestChrome())("dock-panel click swaps #main with immediate pending feedback, virtualizes off-screen rows, and lazy-loads older messages while preserving scroll anchor", async () => {
    const base = `http://127.0.0.1:${server!.port}`;
    const tab = await openTab(`${base}/agent/${smallId}`);
    try {
        // Wait for #dock-panel to render the link to the 250-event chat.
        let foundLink = false;
        for (let i = 0; i < 80; i++) {
            if (await tab.evaluate(`!!document.querySelector("#dock-panel a[href=\\"/agent/${largeId}\\"]")`)) { foundLink = true; break; }
            await Bun.sleep(100);
        }
        expect(foundLink).toBe(true);

        // Tag the document so we verify partial #main swap instead of full browser reload.
        await tab.evaluate("window.__sameDoc = true; 1");
        const pendingState = await tab.evaluate(`(() => {
            const link = document.querySelector("#dock-panel a[href=\\"/agent/${largeId}\\"]");
            link.click();
            return { pending: link.getAttribute("data-nav-pending"), busy: link.getAttribute("aria-busy") };
        })()`);
        expect(pendingState).toEqual({ pending: "true", busy: "true" });

        // Wait for the large chat to swap into #main and position at the bottom.
        let ready = false;
        for (let i = 0; i < 100; i++) {
            ready = await tab.evaluate(`(() => {
                const panel = document.getElementById("chat-panel");
                const msgs = document.getElementById("messages");
                return panel?.dataset.agentId === "${largeId}" && !!msgs && msgs.querySelectorAll(":scope > .w-msg").length > 0 && msgs.scrollTop > 0;
            })()`);
            if (ready) break;
            await Bun.sleep(40);
        }
        expect(ready).toBe(true);

        const initial = await tab.evaluate(`(() => {
            const msgs = document.getElementById("messages");
            const rows = [...msgs.querySelectorAll(":scope > .w-msg, :scope > .chat-tools")];
            const firstMsg = msgs.querySelector(":scope > .w-msg");
            const allMsgs = [...msgs.querySelectorAll(":scope > .w-msg")];
            const lastMsg = allMsgs[allMsgs.length - 1];
            const firstStyle = firstMsg ? getComputedStyle(firstMsg) : null;
            const lastStyle = lastMsg ? getComputedStyle(lastMsg) : null;
            return {
                sameDoc: !!window.__sameDoc,
                path: location.pathname,
                rowCount: rows.length,
                msgCount: allMsgs.length,
                hasHead: !!document.getElementById("msg-head"),
                scrollTop: Math.round(msgs.scrollTop),
                nearBottom: msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight <= 64,
                firstCV: firstStyle?.contentVisibility ?? null,
                firstCIBS: firstStyle?.containIntrinsicBlockSize ?? null,
                lastCV: lastStyle?.contentVisibility ?? null,
            };
        })()`);

        expect(initial.sameDoc).toBe(true);
        expect(initial.path).toBe(`/agent/${largeId}`);
        expect(initial.hasHead).toBe(true);
        // Bounded initial window of 35 events (well under the old 100-event / 75-row load).
        expect(initial.rowCount).toBeLessThanOrEqual(35);
        expect(initial.msgCount).toBeGreaterThan(0);
        expect(initial.msgCount).toBeLessThanOrEqual(25);
        expect(initial.nearBottom).toBe(true);
        // Off-screen message rows carry content-visibility: auto + contain-intrinsic-block-size;
        // newest above-the-fold rows stay visible to avoid initial-fold overhead.
        expect(initial.firstCV).toBe("auto");
        expect(initial.firstCIBS).toMatch(/^auto \d+/);
        expect(initial.lastCV).toBe("visible");

        // Record the visible anchor right before #msg-head swaps so we verify exact scroll-anchor preservation
        // across the IntersectionObserver lazy-load prepend (0-2px drift, never jumping to scrollTop = 0).
        await tab.evaluate(`(() => {
            window.__beforeSwapAnchor = null;
            const onBefore = event => {
                const target = event.detail?.ctx?.target;
                if (target?.id !== "msg-head") return;
                document.removeEventListener("htmx:before:swap", onBefore);
                const msgs = document.getElementById("messages");
                const boxTop = msgs.getBoundingClientRect().top;
                const visible = [...msgs.querySelectorAll(":scope > .w-msg")].find(el => el.getBoundingClientRect().bottom > boxTop + 4);
                window.__beforeSwapAnchor = {
                    anchorId: visible?.id ?? null,
                    anchorTop: visible ? Math.round(visible.getBoundingClientRect().top) : null,
                    scrollTop: Math.round(msgs.scrollTop),
                    msgCount: msgs.querySelectorAll(":scope > .w-msg").length,
                };
            };
            document.addEventListener("htmx:before:swap", onBefore);
            return 1;
        })()`);

        // Scroll up near #msg-head (within IntersectionObserver 400px rootMargin) to trigger lazy-loading.
        const initialMsgCount = await tab.evaluate(`(() => {
            const msgs = document.getElementById("messages");
            const count = msgs.querySelectorAll(":scope > .w-msg").length;
            msgs.scrollTop = 180;
            return count;
        })()`);

        let loadedMore = false;
        for (let i = 0; i < 80; i++) {
            const count = await tab.evaluate(`document.querySelectorAll("#messages > .w-msg").length`);
            if (count > initialMsgCount) { loadedMore = true; break; }
            await Bun.sleep(50);
        }
        expect(loadedMore).toBe(true);
        // Allow the post-swap rAF anchor pin to settle across content-visibility layout frames.
        await Bun.sleep(160);

        const beforeSwap = await tab.evaluate(`window.__beforeSwapAnchor`);
        expect(beforeSwap?.anchorId).toBeTruthy();

        const afterLazy = await tab.evaluate(`(() => {
            const msgs = document.getElementById("messages");
            const anchor = document.getElementById(${JSON.stringify(beforeSwap.anchorId)});
            return {
                msgCount: msgs.querySelectorAll(":scope > .w-msg").length,
                scrollTop: Math.round(msgs.scrollTop),
                anchorTop: anchor ? Math.round(anchor.getBoundingClientRect().top) : null,
                hasHead: !!document.getElementById("msg-head"),
            };
        })()`);

        expect(afterLazy.msgCount).toBeGreaterThan(initialMsgCount);
        expect(afterLazy.scrollTop).toBeGreaterThan(beforeSwap.scrollTop + 200);
        expect(Math.abs(afterLazy.anchorTop - beforeSwap.anchorTop)).toBeLessThanOrEqual(4);
        expect(afterLazy.hasHead).toBe(true);
    } finally {
        await tab.close();
    }
}, 60_000);

test.skipIf(!hasTestChrome())("deep-link #m-<idx> outside the initial 35-event window pages older chunks and reveals the target message", async () => {
    const base = `http://127.0.0.1:${server!.port}`;
    // Event idx 100 is well before the newest 35 events (248 total events).
    const tab = await openTab(`${base}/agent/${largeId}#m-100`);
    try {
        let landed = false;
        for (let i = 0; i < 120; i++) {
            landed = await tab.evaluate(`(() => {
                const el = document.getElementById("m-100");
                const msgs = document.getElementById("messages");
                if (!el || !msgs) return false;
                const r = el.getBoundingClientRect();
                const m = msgs.getBoundingClientRect();
                return r.bottom > m.top && r.top < m.bottom;
            })()`);
            if (landed) break;
            await Bun.sleep(100);
        }
        expect(landed).toBe(true);
    } finally {
        await tab.close();
    }
}, 60_000);
