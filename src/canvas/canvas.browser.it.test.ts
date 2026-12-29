// FUNCTIONAL test in a real (headless) Chrome: the agent opens a canvas while the person's tab is in the
// background. A hidden tab has no event stream (procs/events/client.js drops it), so the canvas.changed
// event never reaches it; canvas.js must catch up when the tab is shown again. Before the fix the canvas
// stayed closed. Runs in the suite's headless Chrome (test/chrome/headless.ts); skipped without Chrome.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import { testChrome, newTab } from "../../test/chrome/headless";

const CDP = (await testChrome()) ?? "";
const ctx: any = await mkTestCtx();
let server: ReturnType<typeof Bun.serve>;

// The canvas sheet under a key of this run: styles.build otherwise serves the sheet a previous process left
// (and rebuilds in the background), so a rule added since would be missing here; the server's file stays its own.
let sheet = "";
beforeAll(async () => {
    await ctx.fns.procs.http.loadRoutes({});
    const style = (ctx.state.procs.styles ?? []).find((s: any) => s.href === "/canvas/canvas.css");
    if (CDP && style) { style.key = `${style.key}_it_${process.pid}`; sheet = await ctx.fns.procs.styles.build({ abs: style.abs, key: style.key, force: true }); }
    // No background rebuild of every sheet from the first page load: it would outlive this file and leave half-written files.
    (ctx.state.procs as any).stylesBootRebuild = true;
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 60, fetch: (req, srv) => ctx.fns.procs.http.handle({ req, server: srv }) });
});
afterAll(async () => {
    server?.stop(true);
    if (sheet) for (const file of [sheet, sheet.replace(/\.css$/, ".in.css")]) await Bun.file(file).delete().catch(() => undefined);
});

async function openTab(url: string) {
    const tab: any = await newTab(CDP, url);
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
    let id = 0;
    const pending = new Map<number, (v: any) => void>();
    ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); pending.get(m.id)?.(m); };
    const evaluate = (expression: string) => new Promise<any>((ok) => {
        pending.set(++id, (m) => ok(m.result?.result?.value));
        ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
    });
    const send = (method: string, params: Record<string, unknown> = {}) => new Promise<any>((ok) => { pending.set(++id, ok); ws.send(JSON.stringify({ id, method, params })); });
    const close = async () => { ws.close(); await tab.close(); };
    return { evaluate, send, close };
}

const canvasState = `(() => { const r = document.querySelector('[data-canvas-agent]'); return { open: !!r?.hasAttribute('data-canvas-open'), tabs: r?.querySelectorAll('[data-canvas-tab]').length ?? -1 }; })()`;
// Chrome's own hidden state cannot be forced on a headless tab, so the page is told it is hidden the way
// the browser does it: visibilityState plus a visibilitychange event (events/client.js then drops its stream).
const setVisibility = (state: "hidden" | "visible") => `Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => '${state}' }); document.dispatchEvent(new Event('visibilitychange')); true`;

test.skipIf(!CDP)("a canvas the agent opened while the tab was hidden opens when the tab is shown again", async () => {
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    const tab = await openTab(`http://127.0.0.1:${server.port}/agent/${agent.id}`);
    try {
        for (let i = 0; i < 100 && !(await tab.evaluate("!!(window.__hyperCanvasInstalled && window.__hyperEventsInstalled && document.querySelector('[data-canvas-agent]'))")); i++) await Bun.sleep(50);
        expect(await tab.evaluate(canvasState)).toEqual({ open: false, tabs: 0 });

        await tab.evaluate(setVisibility("hidden"));
        await ctx.fns.canvas.show({ agentId: agent.id, kind: "html", title: "Drawing", args: { html: "<p>drawing</p>" } });
        await Bun.sleep(300);
        expect((await tab.evaluate(canvasState)).open).toBe(false);   // hidden: no stream, nothing arrived

        await tab.evaluate(setVisibility("visible"));
        let state: any = null;
        for (let i = 0; i < 60; i++) { state = await tab.evaluate(canvasState); if (state.open && state.tabs === 1) break; await Bun.sleep(50); }
        expect(state).toEqual({ open: true, tabs: 1 });
    } finally {
        await tab.close();
    }
}, 30_000);

// The folded chat (canvas_state.chat_collapsed): the canvas takes the page and the chat is a circle in its bottom
// right corner; the message box opens from it on focus (a click, ⌘I), bubbles float above it.
const foldState = `(() => {
    const root = document.querySelector('[data-canvas-agent]'), chat = document.getElementById('chat-panel'), form = document.getElementById('form');
    const box = form.getBoundingClientRect(), hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    const shown = sel => [...chat.querySelectorAll(sel)].filter(el => getComputedStyle(el).display !== 'none');
    const unfold = chat.querySelector('[data-canvas-chat-toggle]').getBoundingClientRect();
    return {
        collapsed: root.hasAttribute('data-chat-collapsed'), open: root.hasAttribute('data-chat-open'),
        size: [Math.round(box.width), Math.round(box.height)], onTop: !!hit && form.contains(hit),
        inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
        focused: document.activeElement?.id === 'input', text: document.getElementById('input').value,
        key: getComputedStyle(form.querySelector('.w-composer-box'), '::after').content,
        bubbles: shown('#messages > .w-msg').map(el => el.dataset.role), unread: form.getAttribute('data-unread'),
        tool: shown('#messages > .chat-tools').map(el => el.querySelector('.w-tool[data-running]')?.dataset.label ?? '').join('|'),
        chatWidth: Math.round(chat.getBoundingClientRect().width),
        at: { circle: [box.left + box.width / 2, box.top + box.height / 2], unfold: [unfold.left + unfold.width / 2, unfold.top + unfold.height / 2] },
    };
})()`;
async function foldedTab(agentId: string) {
    const tab = await openTab(`http://127.0.0.1:${server.port}/agent/${agentId}`);
    await tab.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await tab.send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
    const ready = async () => { for (let i = 0; i < 200 && !(await tab.evaluate("!!(window.__hyperCanvasInstalled && window.htmx && window.hyperKeys && window.hyperCommands?.['chat.focus'] && document.querySelector('[data-canvas-agent] #form'))")); i++) await Bun.sleep(50); };
    const state = () => tab.evaluate(foldState);
    // Polls until the state matches, then asserts it (the page follows the server through events).
    const settle = async (want: Record<string, unknown>) => { let now: any = null; for (let i = 0; i < 60; i++) { now = await state(); if (now && Object.entries(want).every(([k, v]) => JSON.stringify(now[k]) === JSON.stringify(v))) break; await Bun.sleep(50); } expect(now).toMatchObject(want); return now; };
    const click = async ([x, y]: number[]) => { for (const type of ["mousePressed", "mouseReleased"]) await tab.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }); };
    // The chord bound to chat.focus in the default keymap, Mod-i: ⌘I on a Mac, Ctrl+I elsewhere.
    const mac = await tab.evaluate("/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)");
    const focusKey = async () => { for (const type of ["rawKeyDown", "keyUp"]) await tab.send("Input.dispatchKeyEvent", { type, key: "i", code: "KeyI", windowsVirtualKeyCode: 73, modifiers: mac ? 4 : 2 }); };
    const key = async (k: string, code: string, vk: number, text?: string) => { await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) }); await tab.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk }); };
    // Entering a chat focuses its message box, so a folded chat arrives with the field open; Escape leaves the
    // box and an empty one folds back into the circle.
    const rest = async () => { await settle({ collapsed: true, open: true, focused: true }); await key("Escape", "Escape", 27); return settle({ collapsed: true, open: false, focused: false }); };
    await ready();
    return { ...tab, ready, state, settle, click, key, focusKey, rest, keyLabel: mac ? "⌘I" : "Ctrl+I" };
}

test.skipIf(!CDP)("the folded chat is a circle; a click or the focus key opens the message box, a draft keeps it open, the field unfolds the chat", async () => {
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    await ctx.fns.canvas.show({ agentId: agent.id, kind: "html", title: "Drawing", args: { html: "<p>drawing</p>" } });
    await ctx.fns.canvas.update({ agentId: agent.id, chatWidth: 520, chatCollapsed: true });
    const tab = await foldedTab(agent.id);
    try {
        // Entering the chat puts the caret in the message box: the field is open, inside the window, ready to type.
        await tab.settle({ collapsed: true, open: true, focused: true, text: "", inside: true });
        await tab.rest();
        // At rest: the circle, with the key that opens the box written beside it.
        const rest = await tab.settle({ collapsed: true, open: false, size: [44, 44], onTop: true, inside: true, focused: false, key: JSON.stringify(tab.keyLabel) });

        // The key goes to the message box; what is typed there stays text, "i" included.
        await tab.focusKey();
        await tab.settle({ open: true, focused: true, text: "", inside: true, key: "none" });
        await tab.key("i", "KeyI", 73, "i");
        await tab.settle({ open: true, focused: true, text: "i" });
        // Escape leaves the box: a draft keeps the field open, an empty box folds back into the circle.
        await tab.key("Escape", "Escape", 27);
        await tab.settle({ open: true, focused: false, text: "i" });
        // The key works from inside a text field too — here back into the box with the draft.
        await tab.focusKey();
        await tab.settle({ open: true, focused: true, text: "i" });
        await tab.key("Escape", "Escape", 27);
        await tab.evaluate("(() => { const i = document.getElementById('input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()");
        await tab.settle({ open: false, size: [44, 44] });

        // A click on the circle opens the field; its unfold button (a real press, the box keeps the focus) brings the column back.
        await tab.click(rest.at.circle);
        const open = await tab.settle({ open: true, focused: true });
        await tab.click(open.at.unfold);
        await tab.settle({ collapsed: false, open: false, chatWidth: 520 });
        expect(await ctx.fns.canvas.get({ agentId: agent.id })).toMatchObject({ open: true, chatCollapsed: false, chatWidth: 520 });

        // Folded again, a reload keeps it: still the circle, at every width over the canvas and inside the window.
        expect(await tab.evaluate("window.hyperCommands['canvas.toggleChat'].run()")).toBe(true);
        await tab.settle({ collapsed: true });
        await tab.evaluate("document.activeElement?.blur(); location.reload()");
        await Bun.sleep(300);
        await tab.ready();
        await tab.rest();
        for (const width of [1400, 1000, 800, 600, 390]) {
            await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
            await tab.settle({ collapsed: true, open: false, size: [44, 44], onTop: true, inside: true });
        }
        await tab.focusKey();
        await tab.settle({ open: true, focused: true, inside: true });
    } finally {
        await tab.close();
    }
}, 60_000);

test.skipIf(!CDP)("the folded chat shows the latest answer as a bubble with a close cross, counts new answers on the circle and names the running tool", async () => {
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    const id = agent.id;
    let messageIdx = 100;
    const answer = (text: string) => ctx.fns.session.appendAssistantEvent({ id, payload: { text, html: `<p>${text}</p>`, messageIdx: messageIdx++ } });
    await ctx.fns.canvas.show({ agentId: id, kind: "html", title: "Drawing", args: { html: "<p>drawing</p>" } });
    await ctx.fns.session.appendUserMessage({ id, text: "build the table" });
    await answer("Done: the table is built.");
    await ctx.fns.canvas.update({ agentId: id, chatCollapsed: true });
    const tab = await foldedTab(id);
    const runs: Map<string, unknown> = ((ctx.state as any).toolRuns ??= new Map());
    try {
        await tab.rest();
        await tab.settle({ collapsed: true, open: false, bubbles: ["agent"], unread: null, tool: "" });
        // The answer is shown whole — nothing cut, no fade; a very long one scrolls inside its bubble instead.
        const whole = `(() => { const t = [...document.querySelectorAll('#messages > .w-msg[data-role="agent"] .w-msg-text')].pop(), b = t.closest('.w-msg').getBoundingClientRect(); return { cut: t.scrollHeight - t.clientHeight > 1, mask: getComputedStyle(t).maskImage, scrolls: getComputedStyle(t).overflowY, inside: b.top >= 0 && b.bottom <= innerHeight }; })()`;
        expect(await tab.evaluate(whole)).toEqual({ cut: false, mask: "none", scrolls: "auto", inside: true });
        // The cross in the bubble's corner closes it for this browser tab; the answer stays in the chat.
        const corner = await tab.evaluate("(() => { const b = [...document.querySelectorAll('#messages > .w-msg[data-role=\"agent\"]')].pop().getBoundingClientRect(); return [b.right - 12, b.top + 12]; })()");
        await tab.click(corner);
        await tab.settle({ collapsed: true, bubbles: [] });
        await tab.evaluate("location.reload()");
        await Bun.sleep(300);
        await tab.ready();
        await tab.rest();
        await tab.settle({ collapsed: true, bubbles: [], unread: null });
        expect(await tab.evaluate("document.querySelectorAll('#messages > .w-msg').length")).toBe(2);

        // The person asks again and the agent works: their message is the bubble, the running call a chip.
        await ctx.fns.session.appendUserMessage({ id, text: "by week, please" });
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'running', next_run_at = NULL WHERE id = ?", params: [id] });
        runs.set("fold-test", { id: "fold-test", agentId: id, name: "bash", subject: "bun test", icon: "ph-terminal-window", startedAt: Date.now(), timeoutMs: null, tail: "", aborted: false, controller: new AbortController() });
        await tab.evaluate("location.reload()");
        await Bun.sleep(300);
        await tab.ready();
        await tab.rest();
        await tab.settle({ bubbles: ["user"], tool: "bash bun test" });

        // A new answer replaces it and is counted on the circle until the box is opened.
        runs.delete("fold-test");
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'idle' WHERE id = ?", params: [id] });
        await answer("Rebuilt by week. " + "Every line of a long answer stays readable. ".repeat(12));
        await tab.settle({ bubbles: ["agent"], unread: "1", tool: "" });
        expect(await tab.evaluate(whole)).toEqual({ cut: false, mask: "none", scrolls: "auto", inside: true });
        await answer("And a very long one. " + "It scrolls inside the bubble and never leaves the window. ".repeat(160));
        await tab.settle({ bubbles: ["agent"], unread: "2", tool: "" });
        expect(await tab.evaluate(whole)).toEqual({ cut: true, mask: "none", scrolls: "auto", inside: true });
        await tab.focusKey();
        await tab.settle({ open: true, focused: true, unread: null, bubbles: ["agent"] });
        // The same key again puts everything away: the bubbles close and the field folds into the circle — with a
        // draft too, which waits in the box for the next time.
        await tab.key("x", "KeyX", 88, "x");
        await tab.settle({ open: true, focused: true, text: "x" });
        await tab.focusKey();
        await tab.settle({ open: false, focused: false, size: [44, 44], bubbles: [], unread: null, text: "x" });
        await tab.focusKey();
        await tab.settle({ open: true, focused: true, bubbles: [], text: "x" });
        // A new answer is a new bubble.
        await answer("One more.");
        await tab.settle({ open: true, bubbles: ["agent"] });
    } finally {
        runs.delete("fold-test");
        await tab.close();
    }
}, 60_000);

test.skipIf(!CDP)("switching to a chat whose chat is folded puts the caret in its message box", async () => {
    const from = await ctx.fns.agent.start({ model: "mock:test", title: "column chat" });
    const to = await ctx.fns.agent.start({ model: "mock:test", title: "folded chat" });
    await ctx.fns.canvas.show({ agentId: to.id, kind: "html", title: "Drawing", args: { html: "<p>drawing</p>" } });
    await ctx.fns.canvas.update({ agentId: to.id, chatCollapsed: true });
    const tab = await openTab(`http://127.0.0.1:${server.port}/agent/${from.id}`);
    try {
        await tab.send("Emulation.setFocusEmulationEnabled", { enabled: true });
        await tab.send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
        const here = (id: string) => `(() => { const r = document.querySelector('[data-canvas-agent="${id}"]'); return !!r && !!window.__hyperCanvasInstalled && { collapsed: r.hasAttribute('data-chat-collapsed'), open: r.hasAttribute('data-chat-open'), focused: document.activeElement?.id === 'input' && r.contains(document.activeElement) }; })()`;
        const until = async (id: string, want: Record<string, boolean>) => { let now: any = null; for (let i = 0; i < 100; i++) { now = await tab.evaluate(here(id)); if (now && JSON.stringify(now) === JSON.stringify(want)) break; await Bun.sleep(50); } return now; };
        expect(await until(from.id, { collapsed: false, open: false, focused: true })).toEqual({ collapsed: false, open: false, focused: true });
        // The way the person switches: the chat's row in the navigation.
        const link = `[...document.querySelectorAll('a[href="/agent/${to.id}"], [hx-get="/agent/${to.id}"]')].find(el => el.offsetParent !== null)`;
        for (let i = 0; i < 60 && !(await tab.evaluate(`!!${link}`)); i++) await Bun.sleep(50);
        expect(await tab.evaluate(`(() => { const el = ${link}; if (!el) return 'no link'; el.click(); return 'clicked'; })()`)).toBe("clicked");
        expect(await until(to.id, { collapsed: true, open: true, focused: true })).toEqual({ collapsed: true, open: true, focused: true });
        // And typing lands in the box right away.
        await tab.send("Input.insertText", { text: "hi" });
        expect(await tab.evaluate("document.getElementById('input').value")).toBe("hi");
    } finally {
        await tab.close();
    }
}, 30_000);

// HYPE-2: a plain GET form in a view tab (a search box, a filter bar) with action="/rpc/<fn>" used to submit the
// whole page: the browser left for the /rpc address and the chat and the canvas were gone. canvas.js now moves
// the tab instead, like a link (docs/canvas-links.md, "Forms inside a tab"). Real views, the real script, a real
// submit — typed text, then the button or Enter.
async function viewTab(agentId: string) {
    const tab = await openTab(`http://127.0.0.1:${server.port}/agent/${agentId}`);
    await tab.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await tab.send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
    const until = async <T>(read: () => Promise<T>, ok: (now: T) => boolean) => { let now = await read(); for (let i = 0; i < 100 && !ok(now); i++) { await Bun.sleep(50); now = await read(); } return now; };
    // The tab's form is in the page (the body of the tab now shown), and the scripts that own it are loaded.
    const formReady = (fn: string) => until(() => tab.evaluate(`!!(window.__hyperCanvasInstalled && window.htmx && document.querySelector('[data-canvas-body][data-canvas-kind="view"] [data-rpc-view="${fn}"] form'))`), Boolean);
    const item = async (id: number) => (await ctx.fns.canvas.list({ agentId })).find((i: any) => i.id === id);
    // Polls the server's tab until its params are these, then returns it.
    const moved = (id: number, params: Record<string, unknown>) => until(() => item(id), now => JSON.stringify(now?.args?.params) === JSON.stringify(params));
    // Where the person is: still on the chat page, with the chat and the open canvas around the tab.
    const shell = () => tab.evaluate(`({ path: location.pathname, chat: !!document.getElementById('chat-panel'), canvas: !!document.querySelector('[data-canvas-agent][data-canvas-open] [data-canvas-body]') })`);
    const type = async (selector: string, text: string) => {
        expect(await tab.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.scrollIntoView({ block: 'center' }); el.focus(); el.select?.(); return document.activeElement === el; })()`)).toBe(true);
        await tab.send("Input.insertText", { text });
    };
    const click = async (selector: string) => {
        const at = await tab.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
        expect(at).toBeTruthy();
        for (const kind of ["mousePressed", "mouseReleased"]) await tab.send("Input.dispatchMouseEvent", { type: kind, x: at[0], y: at[1], button: "left", clickCount: 1 });
    };
    const enter = async () => { await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" }); await tab.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }); };
    return { ...tab, until, formReady, item, moved, shell, type, click, enter };
}

test.skipIf(!CDP)("a GET search form in a view tab moves the tab and keeps the chat: skills.page by its button, memory.viewer by Enter", async () => {
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    const here = { path: `/agent/${agent.id}`, chat: true, canvas: true };
    const skills = await ctx.fns.canvas.show({ agentId: agent.id, kind: "view", args: { fn: "skills.page", params: { pack: "local" } } });
    const tab = await viewTab(agent.id);
    try {
        expect(await tab.formReady("skills.page")).toBe(true);
        await tab.type('[data-canvas-view] form[action="/rpc/skills.page"] input[name="q"]', "no-such-skill");
        await tab.click('[data-canvas-view] form[action="/rpc/skills.page"] button');
        // The hidden pack field and the typed text are the view's new params; one history step, as for a link.
        const filtered = await tab.moved(skills.id, { pack: "local", q: "no-such-skill" });
        expect(filtered.args).toMatchObject({ fn: "skills.page", params: { pack: "local", q: "no-such-skill" } });
        expect(filtered.state.back).toEqual(["/rpc/skills.page?" + encodeURIComponent('{"pack":"local"}')]);
        expect(await tab.shell()).toEqual(here);
        // The new body is in the tab: the field shows what was searched, the address bar the new address.
        expect(await tab.until(() => tab.evaluate(`document.querySelector('[data-canvas-view] form[action="/rpc/skills.page"] input[name="q"]')?.value`), v => v === "no-such-skill")).toBe("no-such-skill");
        expect(await tab.evaluate(`document.querySelector('[data-canvas-navigate-kind="view"] input[name="url"]').value`)).toBe('/rpc/skills.page?{"pack":"local","q":"no-such-skill"}');
        // ◀ returns to the page the form was sent from.
        await tab.click('[data-canvas-step="back"]');
        expect((await tab.moved(skills.id, { pack: "local" })).state.forward).toHaveLength(1);
        expect(await tab.shell()).toEqual(here);

        // memory.viewer: a form without a button, sent by Enter in its only text field; the kind filter rides along.
        const memory = await ctx.fns.canvas.show({ agentId: agent.id, kind: "view", args: { fn: "memory.viewer", params: { kind: "fact" } } });
        expect(await tab.formReady("memory.viewer")).toBe(true);
        await tab.type('[data-canvas-view] form[action="/rpc/memory.viewer"] input[name="q"]', "alpha beta");
        await tab.enter();
        const found = await tab.moved(memory.id, { kind: "fact", q: "alpha beta" });
        expect(found.args).toMatchObject({ fn: "memory.viewer", params: { kind: "fact", q: "alpha beta" } });
        expect(found.state.back).toHaveLength(1);
        expect(await tab.shell()).toEqual(here);
        expect(await tab.until(() => tab.evaluate(`document.querySelector('[data-canvas-view] form[action="/rpc/memory.viewer"] input[name="q"]')?.value`), v => v === "alpha beta")).toBe("alpha beta");
    } finally {
        await tab.close();
    }
}, 60_000);

// While the page's own tab action is on its way it does not follow canvas.changed (the answer brings the panel).
// A change somebody else made in that window — the agent opening a tab — must still be shown once the action is
// drawn. The answer of the page's request is held here, so the order is fixed: navigate, show, event, answer.
test.skipIf(!CDP)("a tab the agent opens while the person's own tab action is still on its way is shown once that action is drawn", async () => {
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    const skills = await ctx.fns.canvas.show({ agentId: agent.id, kind: "view", args: { fn: "skills.page", params: { pack: "local" } } });
    const tab = await viewTab(agent.id);
    const shown = () => tab.evaluate(`document.querySelector('[data-canvas-body]')?.getAttribute('data-canvas-item')`);
    try {
        expect(await tab.formReady("skills.page")).toBe(true);
        await tab.evaluate(`(() => {
            const real = window.fetch;
            window.__release = null;
            window.fetch = (...a) => { const p = real(...a); return a[1]?.method === 'POST' && String(a[0]).startsWith('/canvas/') ? p.then(r => new Promise(done => { window.__release = () => done(r); })) : p; };
            window.__events = 0;
            window.hyperLive.subscribe({ name: 'test-probe', types: ['canvas.changed'], onEvent: () => { window.__events++; }, resync: () => {} });
            return true;
        })()`);
        await tab.type('[data-canvas-view] form[action="/rpc/skills.page"] input[name="q"]', "no-such-skill");
        await tab.click('[data-canvas-view] form[action="/rpc/skills.page"] button');
        await tab.moved(skills.id, { pack: "local", q: "no-such-skill" });
        expect(await tab.until(() => tab.evaluate("typeof window.__release === 'function'"), Boolean)).toBe(true);   // answered, not yet drawn
        const before = await tab.evaluate("window.__events");
        const memory = await ctx.fns.canvas.show({ agentId: agent.id, kind: "view", args: { fn: "memory.viewer", params: {} } });
        expect(await tab.until(() => tab.evaluate("window.__events"), n => n > before)).toBeGreaterThan(before);       // the event came and was skipped
        expect(await shown()).toBe(String(skills.id));
        await tab.evaluate("(window.__release(), true)");
        expect(await tab.until(shown, id => id === String(memory.id))).toBe(String(memory.id));
        expect(await tab.formReady("memory.viewer")).toBe(true);
    } finally {
        await tab.close();
    }
}, 60_000);

test.skipIf(!CDP)("a view form's fields go over its action's params as strings; data-canvas-open works as on a link; POST, htmx, other windows and other addresses stay the browser's", async () => {
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    const here = { path: `/agent/${agent.id}`, chat: true, canvas: true };
    const first = await ctx.fns.canvas.show({ agentId: agent.id, kind: "view", args: { fn: "memory.viewer", params: {} } });
    const tab = await viewTab(agent.id);
    try {
        expect(await tab.formReady("memory.viewer")).toBe(true);
        // What the page did with each submit: the canvas requests it sent, the browser tabs it asked for, and — from
        // a listener added after canvas.js, so it runs after it — whether the submit was still the browser's. That
        // listener also stops the submit, so a form the canvas left alone does not take this page away mid-test.
        await tab.evaluate(`(() => {
            window.__canvasPosts = []; window.__opened = []; window.__submits = [];
            const send = window.fetch;
            window.fetch = (url, init) => {
                if (String(url).startsWith('/canvas/') && init?.method === 'POST') { const body = JSON.parse(init.body); if (body.navigate || body.show) window.__canvasPosts.push(body); }
                return send(url, init);
            };
            window.open = url => { window.__opened.push(String(url)); return null; };
            document.addEventListener('submit', event => { window.__submits.push({ form: event.target.id, taken: event.defaultPrevented }); event.preventDefault(); });
            // Adds a form to the tab's view and sends it: by its [data-go] button when it has one, else like Enter.
            window.__send = html => {
                const view = document.querySelector('[data-canvas-body][data-canvas-kind="view"] [data-canvas-view]');
                view.insertAdjacentHTML('beforeend', html);
                const form = view.lastElementChild;
                window.htmx.process(form);
                const go = form.querySelector('[data-go]');
                if (go) go.click(); else form.requestSubmit();
                return true;
            };
        })()`);
        const send = async (html: string) => { expect(await tab.evaluate(`window.__send(${JSON.stringify(html)})`)).toBe(true); };
        const posts = (): Promise<any[]> => tab.evaluate("window.__canvasPosts");
        const json = (params: Record<string, unknown>) => encodeURIComponent(JSON.stringify(params));
        const tabs = async () => (await ctx.fns.canvas.list({ agentId: agent.id })).length;

        // The action's own params (the canonical JSON address) with the fields over them: a filled field sets its
        // param, a blank one removes it, a name used twice keeps its last value (as GET /rpc reads ?tag=a&tag=b), the
        // pressed button's name=value is a field. Every value is a string — the form's "5" is not the number 5.
        await send(`<form id="merge" method="get" action="/rpc/memory.viewer?${json({ kind: "fact", sort: "key" })}">
            <input name="q" value="alpha"><input name="kind" value="  "><input name="limit" type="number" value="5">
            <select name="sort"><option value="key">key</option><option value="reads" selected>reads</option></select>
            <input type="checkbox" name="tag" value="a" checked><input type="checkbox" name="tag" value="b" checked><input type="checkbox" name="tag" value="c">
            <button name="skipped" value="1">other</button><button data-go name="obsolete" value="1">go</button></form>`);
        const merged = { limit: "5", obsolete: "1", q: "alpha", sort: "reads", tag: "b" };
        let now = await tab.moved(first.id, merged);
        expect(now.args.params).toEqual(merged);
        expect(now.state.back).toEqual(["/rpc/memory.viewer"]);
        expect(await posts()).toEqual([{ navigate: { itemId: first.id, url: "/rpc/memory.viewer?" + json({ sort: "reads", q: "alpha", limit: "5", tag: "b", obsolete: "1" }) } }]);

        // An action written as ?a=1&b=2 is read the way GET /rpc reads it. No method is GET.
        expect(await tab.formReady("memory.viewer")).toBe(true);
        await send(`<form id="pairs" action="/rpc/memory.viewer?kind=fact&amp;sort=key"><input name="q" value="beta"></form>`);
        now = await tab.moved(first.id, { kind: "fact", q: "beta", sort: "key" });
        expect(now.state.back).toHaveLength(2);

        // data-canvas-open="replace": the same tab, no history step (a filter of one page).
        expect(await tab.formReady("memory.viewer")).toBe(true);
        await send(`<form id="replace" method="GET" data-canvas-open="replace" action="/rpc/memory.viewer"><input name="q" value="gamma"></form>`);
        now = await tab.moved(first.id, { q: "gamma" });
        expect(now.state.back).toHaveLength(2);

        // The pressed button may name another view (formaction), as it may for the browser.
        expect(await tab.formReady("memory.viewer")).toBe(true);
        await send(`<form id="formaction" method="get" action="/rpc/memory.viewer"><input name="q" value="delta"><button data-go formaction="/rpc/skills.page">go</button></form>`);
        now = await tab.moved(first.id, { q: "delta" });
        expect(now.args.fn).toBe("skills.page");
        expect(now.state.back).toHaveLength(3);

        // data-canvas-open="tab": a new canvas tab; this one stays where it is.
        expect(await tab.formReady("skills.page")).toBe(true);
        expect(await tabs()).toBe(1);
        await send(`<form id="beside" method="get" data-canvas-open="tab" action="/rpc/memory.viewer"><input name="q" value="epsilon"></form>`);
        expect(await tab.until(tabs, n => n === 2)).toBe(2);
        const beside = (await ctx.fns.canvas.list({ agentId: agent.id })).find((i: any) => i.id !== first.id);
        expect(beside.args).toMatchObject({ fn: "memory.viewer", params: { q: "epsilon" } });
        expect((await tab.item(first.id)).args).toMatchObject({ fn: "skills.page", params: { q: "delta" } });
        expect((await posts()).at(-1)).toEqual({ show: { kind: "view", args: { url: "/rpc/memory.viewer?" + json({ q: "epsilon" }) } } });
        expect(await tab.until(() => tab.evaluate(`document.querySelector('[data-canvas-body]')?.getAttribute('data-canvas-item')`), id => id === String(beside.id))).toBe(String(beside.id));
        expect(await tab.formReady("memory.viewer")).toBe(true);

        // data-canvas-open="browser": the address in a new browser tab; no canvas tab moves.
        const sent = (await posts()).length;
        await send(`<form id="browser" method="get" data-canvas-open="browser" action="/rpc/memory.viewer"><input name="q" value="zeta"></form>`);
        expect(await tab.evaluate("window.__opened")).toEqual([`http://127.0.0.1:${server.port}/rpc/memory.viewer?${json({ q: "zeta" })}`]);
        // Every one of these was taken from the browser by the canvas.
        expect(await tab.evaluate("window.__submits")).toEqual(["merge", "pairs", "replace", "formaction", "beside", "browser"].map(form => ({ form, taken: true })));

        // Left to the browser: POST (the form's or the pressed button's), another window (target, formtarget),
        // an address that is no view, another origin, the tab's own address bar.
        await tab.evaluate("window.__submits = []; true");
        const field = `<input name="q" value="eta">`;
        await send(`<form id="post" method="post" action="/rpc/memory.viewer">${field}</form>`);
        await send(`<form id="formmethod" method="get" action="/rpc/memory.viewer">${field}<button data-go formmethod="post">go</button></form>`);
        await send(`<form id="dialog" method="dialog" action="/rpc/memory.viewer">${field}</form>`);
        await send(`<form id="blank" method="get" target="_blank" action="/rpc/memory.viewer">${field}</form>`);
        await send(`<form id="formtarget" method="get" action="/rpc/memory.viewer">${field}<button data-go formtarget="results">go</button></form>`);
        await send(`<form id="page" method="get" action="/search">${field}</form>`);
        await send(`<form id="nested" method="get" action="/rpc/memory.viewer/more">${field}</form>`);
        await send(`<form id="elsewhere" method="get" action="https://example.com/rpc/memory.viewer">${field}</form>`);
        expect(await tab.evaluate("window.__submits")).toEqual(["post", "formmethod", "dialog", "blank", "formtarget", "page", "nested", "elsewhere"].map(form => ({ form, taken: false })));
        // Forms htmx owns — hx-get, the shell's hx-popup — make their own request; the canvas adds none.
        await send(`<form id="htmx" method="get" action="/rpc/memory.viewer" hx-get="/rpc/memory.viewer" hx-swap="none">${field}</form>`);
        await send(`<form id="htmx-data" method="get" action="/rpc/memory.viewer" data-hx-get="/rpc/memory.viewer" data-hx-swap="none">${field}</form>`);
        await send(`<form id="popup" method="get" action="/rpc/memory.viewer" hx-popup="memory.viewer">${field}</form>`);
        await Bun.sleep(200);
        expect(await posts()).toHaveLength(sent);
        expect(await tab.evaluate("window.__opened")).toHaveLength(1);
        expect(await tabs()).toBe(2);
        expect((await tab.item(beside.id)).args.params).toEqual({ q: "epsilon" });
        expect((await tab.item(first.id)).args).toMatchObject({ fn: "skills.page", params: { q: "delta" } });
        expect(await tab.shell()).toEqual(here);
    } finally {
        await tab.close();
    }
}, 60_000);

// Links in the chat (docs/canvas-links.md, "in the chat"). The handler looked for .prose only while answers are drawn
// as .w-markdown, so the browser followed every link of an answer in the chat's own tab and the chat was gone.
test.skipIf(!CDP)("a link in an agent's answer never replaces the chat: canvas tab, else a new browser tab", async () => {
    const site = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: req => new Response("<p>site</p>", { headers: { "content-type": "text/html", ...(new URL(req.url).pathname === "/deny" ? { "x-frame-options": "DENY" } : {}) } }) });
    const origin = `http://127.0.0.1:${site.port}`;
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    const links: Record<string, string> = {
        view: "/rpc/skills.page?%7B%7D", file: `/files/absolute${process.cwd()}/README.md`, site: `${origin}/ok`, deny: `${origin}/deny`,
        settings: "/settings", other: "/agent/someone-else", own: `/agent/${agent.id}#m-0`,
    };
    // mkTestCtx renders Markdown as is, so the answer is written as the HTML it would become.
    const html = Object.entries(links).map(([name, href]) => `<p><a href="${href}">${name}</a></p>`).join("") + `<p><a href="/settings" target="_blank">blank</a></p>`;
    await ctx.fns.session.appendAssistantEvent({ id: agent.id, payload: { text: html, messageIdx: 0 } });
    const address = `/agent/${agent.id}`;
    const tab = await openTab(`http://127.0.0.1:${server.port}${address}`);
    try {
        const ready = "!!(window.__hyperCanvasInstalled && document.querySelector('[data-canvas-agent]') && document.querySelector('#chat-panel .w-markdown a[href]'))";
        for (let i = 0; i < 100 && !(await tab.evaluate(ready)); i++) await Bun.sleep(50);
        expect(await tab.evaluate(ready)).toBe(true);
        // __stay is lost when the page is left, even for a page that looks the same.
        await tab.evaluate("window.__stay = true; window.__opened = []; window.open = url => { window.__opened.push(String(url)); return null; }; true");
        const now = () => tab.evaluate("({ stay: !!window.__stay, path: location.pathname, tabs: document.querySelectorAll('[data-canvas-tab]').length, opened: window.__opened })");
        const click = (name: string) => tab.evaluate(`[...document.querySelectorAll('#chat-panel .w-markdown a[href]')].find(a => a.textContent === '${name}').click(); true`);
        const opened: string[] = [];
        let tabs = 0;
        for (const [name, where] of [["view", "canvas"], ["file", "canvas"], ["site", "canvas"], ["deny", "browser"], ["settings", "browser"], ["other", "browser"], ["own", "here"]] as const) {
            await click(name);
            if (where === "canvas") tabs++;
            if (where === "browser") opened.push(new URL(links[name]!, `http://127.0.0.1:${server.port}`).href);
            const want = { stay: true, path: address, tabs, opened };
            let state: any = null;
            for (let i = 0; i < 100; i++) { state = await now(); if (!state?.stay || Bun.deepEquals(state, want)) break; await Bun.sleep(50); }
            expect({ name, ...state }).toEqual({ name, ...want });
        }

        // The browser's own clicks stay the browser's: the handler must not cancel them.
        const cancelled = await tab.evaluate(`(() => {
            const seen = {};
            const last = e => { seen.now = e.defaultPrevented; e.preventDefault(); };
            window.addEventListener('click', last);
            const press = (name, init) => { [...document.querySelectorAll('#chat-panel .w-markdown a[href]')].find(a => a.textContent === name).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init })); return seen.now; };
            const out = { blank: press('blank', {}), ctrl: press('view', { ctrlKey: true }), meta: press('settings', { metaKey: true }), plain: press('settings', {}) };
            window.removeEventListener('click', last);
            return out;
        })()`);
        expect(cancelled).toEqual({ blank: false, ctrl: false, meta: false, plain: true });
    } finally {
        await tab.close();
        site.stop(true);
    }
}, 60_000);

test.skipIf(!CDP)("a link in the text of an input card opens on the canvas too", async () => {
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    await ctx.fns.input.request({ agentId: agent.id, kind: "confirm", title: "Send?", message: '<a href="/rpc/skills.page?%7B%7D">view</a>', spec: {} });
    const tab = await openTab(`http://127.0.0.1:${server.port}/agent/${agent.id}`);
    try {
        const ready = "!!(window.__hyperCanvasInstalled && document.querySelector('[data-canvas-agent]') && document.querySelector('#chat-panel .prose a[href]'))";
        for (let i = 0; i < 100 && !(await tab.evaluate(ready)); i++) await Bun.sleep(50);
        expect(await tab.evaluate(ready)).toBe(true);
        await tab.evaluate("window.__stay = true; document.querySelector('#chat-panel .prose a[href]').click(); true");
        let state: any = null;
        for (let i = 0; i < 100; i++) { state = await tab.evaluate("({ stay: !!window.__stay, tabs: document.querySelectorAll('[data-canvas-tab]').length })"); if (!state?.stay || state.tabs === 1) break; await Bun.sleep(50); }
        expect(state).toEqual({ stay: true, tabs: 1 });
    } finally {
        await tab.close();
    }
}, 30_000);
