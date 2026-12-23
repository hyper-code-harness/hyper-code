// The restart loaders in a real headless Chrome against the real page, route handlers and event stream:
//   - the shell's reconnect pill (#hyper-reconnect-loader): a glitch shorter than the grace never shows it; an outage
//     shows it with an indeterminate <progress>; the pill goes when the stream is back; a different server process
//     reloads the page, saying so first;
//   - /update: "Update and restart" shows the loader, one POST at most, walks Updating -> Restarting -> Reconnecting
//     and ends on "Updated" once the restarted server runs the staged commit.
// The server is Bun.serve in this process, stopped and started again on the same port to play the restart. Skipped
// when no Chrome is installed (test/chrome/headless.ts).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { mkTestCtx } from "../_testCtx.entry";
import { testChrome } from "../../test/chrome/headless";

const CDP = (await testChrome()) ?? "";
const ctx: any = await mkTestCtx();
let server: ReturnType<typeof Bun.serve>;
let port = 0;
const realExit = process.exit;

const OLD = "a".repeat(40), NEW = "b".repeat(40);
let head = OLD;
let applied = false;
let applyCalls = 0;

const serve = (p: number) => Bun.serve({
    port: p, hostname: "127.0.0.1", idleTimeout: 60,
    fetch: (req, srv) => {
        if (req.method === "POST" && new URL(req.url).pathname === "/update/apply") applyCalls++;
        return ctx.fns.procs.http.handle({ req, server: srv });
    },
});
// The apply route stages its request in <root>/.runtime; the checkout's .runtime is git-ignored, and the file is removed after the run.
const pendingFile = () => join(String(ctx.state.root ?? process.cwd()), ".runtime", "update-pending.json");

beforeAll(async () => {
    ctx.state.serverStart = Date.now();
    ctx.env.HYPER_UPDATE_SUPERVISOR = "run-service";
    const reg = ctx.state.registry;
    reg.update.check = async () => applied
        ? { state: "current", current: head, target: head, upstream: "origin/main", ahead: 0, behind: 0, clean: true, checkedAt: 0, message: "Hyper is up to date" }
        : { state: "available", current: OLD, target: NEW, upstream: "origin/main", ahead: 0, behind: 1, clean: true, checkedAt: 0, message: "1 update available" };
    reg.git.run = async (_c: unknown, _s: unknown, o: { args: string[] }) =>
        ({ ok: true, stderr: "", stdout: o.args[0] === "rev-parse" ? head + "\n" : o.args[0] === "log" ? "b1\tfix things\n" : "src/x.ts\n" });
    reg.auth.verifyCsrf = async () => true;
    // The restart: the route stops the server, the supervisor starts the next one. Here the "next one" has a new
    // boot time and the staged commit, and comes up 2.5 s later.
    reg.procs.lifecycle.stop = async () => {
        server.stop(true);
        setTimeout(() => { head = NEW; applied = true; ctx.state.serverStart += 1; server = serve(port); }, 2500);
        return { stopped: [] };
    };
    (process as any).exit = () => {};
    await ctx.fns.procs.http.loadRoutes({});
    server = serve(0);
    port = server.port ?? 0;
});
afterAll(async () => { (process as any).exit = realExit; server?.stop(true); await rm(pendingFile(), { force: true }); });

/** Brings the server back when a failed test left it stopped. */
const recover = async () => { if (!(await fetch(`http://127.0.0.1:${port}/ui/control.js`, { signal: AbortSignal.timeout(1000) }).then(r => r.ok, () => false))) server = serve(port); };
const until = async (fn: () => Promise<boolean>, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await Bun.sleep(40); } return false; };

// Runs in every document the tab loads: records what the loaders show, so a reload does not lose it.
const RECORDER = `(() => {
  const push = (key, value) => { const a = JSON.parse(sessionStorage.getItem(key) || '[]'); if (a.at(-1) !== value) { a.push(value); sessionStorage.setItem(key, JSON.stringify(a)); } };
  document.addEventListener('DOMContentLoaded', () => {
    const phase = document.querySelector('[data-update-phase]');
    if (phase) { const rec = () => phase.textContent && push('__phases', phase.textContent); new MutationObserver(rec).observe(phase, { childList: true, characterData: true, subtree: true }); rec(); }
    new MutationObserver(() => { const t = document.querySelector('#hyper-reconnect-loader .w-reconnect-text'); if (t && !t.parentElement.hidden && t.textContent) push('__pill', t.textContent); }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  });
})()`;

async function openPage(path: string) {
    const tab: any = await (await fetch(`${CDP}/json/new?about:blank`, { method: "PUT" })).json();
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
    let id = 0;
    const errors: string[] = [];
    const pending = new Map<number, (v: any) => void>();
    ws.onmessage = (e) => {
        const m = JSON.parse(String(e.data));
        pending.get(m.id)?.(m);
        if (m.method === "Runtime.exceptionThrown") errors.push(String(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text));
        if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a: any) => a.value ?? a.description).join(" "));
    };
    const send = (method: string, params: any = {}) => new Promise<any>((ok) => { pending.set(++id, ok); ws.send(JSON.stringify({ id, method, params })); });
    const evaluate = async (expression: string) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Page.addScriptToEvaluateOnNewDocument", { source: RECORDER });
    // The machine's own accessibility settings must not decide the result (macOS may ask for reduced motion).
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }, { name: "forced-colors", value: "none" }] });
    await send("Page.navigate", { url: `http://127.0.0.1:${port}${path}` });
    expect(await until(async () => await evaluate("!!(window.hyperLive && window.hyperReconnect && window.hyperLive.connected() === true)"), 10_000)).toBe(true);
    // Let the page's own live regions finish their first loads: a request cut off by the stop below is an htmx error
    // that has nothing to do with the loaders.
    await Bun.sleep(1500);
    const close = async () => { ws.close(); await fetch(`${CDP}/json/close/${tab.id}`).catch(() => null); };
    return { evaluate, send, errors, close };
}

const pillVisible = `(() => { const p = document.getElementById('hyper-reconnect-loader'); return !!p && !p.hidden && p.getBoundingClientRect().width > 0; })()`;

test.skipIf(!CDP)("reconnect pill: a glitch under the grace never shows it; an outage shows a spinner and the pill leaves with the stream", async () => {
    await recover();
    applied = false; head = OLD;
    const page = await openPage("/update");
    try {
        await page.evaluate(`window.__marker = 1; window.__ever = false; setInterval(() => { if (${pillVisible}) window.__ever = true; }, 20); true`);

        // 300 ms without a server: under the 800 ms grace, so nothing may appear.
        server.stop(true);
        await Bun.sleep(300);
        server = serve(port);
        expect(await until(async () => await page.evaluate("window.hyperLive.connected() === true"), 5000)).toBe(true);
        await Bun.sleep(1200);
        expect(await page.evaluate("window.__ever")).toBe(false);

        // A real outage: the pill appears after the grace and not before.
        const t0 = Date.now();
        server.stop(true);
        await Bun.sleep(400);
        expect(await page.evaluate(pillVisible)).toBe(false);
        expect(await until(async () => await page.evaluate(pillVisible), 3000)).toBe(true);
        expect(Date.now() - t0).toBeGreaterThanOrEqual(700);

        const shown = await page.evaluate(`(() => {
            const pill = document.getElementById('hyper-reconnect-loader');
            const bar = pill.querySelector('progress');
            const box = pill.getBoundingClientRect();
            return { text: pill.textContent, indeterminate: bar.matches(':indeterminate') && !bar.hasAttribute('value'), barWidth: bar.getBoundingClientRect().width,
              surface: getComputedStyle(pill).backgroundColor, border: getComputedStyle(pill).borderTopWidth, shadow: getComputedStyle(pill).boxShadow,
              centred: Math.abs(box.left + box.width / 2 - document.documentElement.clientWidth / 2) < 2, box: [box.left, box.width, document.documentElement.clientWidth], top: box.top, liveInside: pill.querySelectorAll('[aria-live],[role=status],[role=alert]').length,
              regions: document.querySelectorAll('[aria-live=polite]').length, announced: document.querySelector('[aria-live=polite]').textContent,
              animation: getComputedStyle(bar).animationName, duration: getComputedStyle(bar).animationDuration };
        })()`);
        expect(shown.text).toBe("Reconnecting…");
        expect(shown.indeterminate).toBe(true);
        expect(shown.barWidth).toBeGreaterThan(8);
        expect(shown.border).toBe("1px");
        expect(shown.shadow).not.toBe("none");
        expect([shown.centred, shown.box]).toEqual([true, shown.box]);
        expect(shown.top).toBeGreaterThan(0);
        expect(shown.liveInside).toBe(0);               // the pill itself is not a live region: no per-tick chatter
        expect(shown.regions).toBe(1);
        expect(shown.announced).toBe("Reconnecting…");  // announced once, on the transition
        expect(shown.animation).toBe("w-spin");
        expect(shown.duration).toBe("0.9s");

        // Reduced motion slows the turn, never stops it; forced colours keep the ring visible.
        await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "forced-colors", value: "active" }] });
        const media = await page.evaluate(`(() => { const s = getComputedStyle(document.querySelector('#hyper-reconnect-loader progress')); return { name: s.animationName, duration: s.animationDuration, adjust: s.forcedColorAdjust }; })()`);
        expect(media).toEqual({ name: "w-spin", duration: "6s", adjust: "none" });
        await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }, { name: "forced-colors", value: "none" }] });

        // The server is back: the pill goes at once, the page is not reloaded.
        server = serve(port);
        expect(await until(async () => !(await page.evaluate(pillVisible)), 4000)).toBe(true);
        expect(await page.evaluate("window.__marker")).toBe(1);
        expect(await page.evaluate("document.querySelector('[aria-live=polite]').textContent")).toBe("Reconnected");
        expect(page.errors).toEqual([]);
    } finally { await page.close(); }
}, 40_000);

test.skipIf(!CDP)("reconnect pill: a different server process reloads the page and the pill says so first", async () => {
    await recover();
    applied = false; head = OLD;
    const page = await openPage("/update");
    try {
        await page.evaluate("sessionStorage.clear(); window.__marker = 1; true");
        server.stop(true);
        expect(await until(async () => await page.evaluate(pillVisible), 3000)).toBe(true);
        ctx.state.serverStart += 1;
        server = serve(port);
        expect(await until(async () => (await page.evaluate("window.__marker")) !== 1, 6000)).toBe(true);   // reloaded
        expect(await until(async () => await page.evaluate("!!window.hyperLive && window.hyperLive.connected() === true"), 6000)).toBe(true);
        expect(await page.evaluate(pillVisible)).toBe(false);
        const texts = JSON.parse(await page.evaluate("sessionStorage.getItem('__pill') || '[]'"));
        expect(texts[0]).toBe("Reconnecting…");
        expect(texts.at(-1)).toBe("Updated. Reloading…");
        expect(page.errors).toEqual([]);
    } finally { await page.close(); }
}, 40_000);

test.skipIf(!CDP)("/update: the loader shows while applying, clicks are not doubled, and the page ends on Updated", async () => {
    await recover();
    applied = false; head = OLD; applyCalls = 0;
    const bootBefore = ctx.state.serverStart;
    const page = await openPage("/update");
    try {
        await page.evaluate("sessionStorage.clear(); true");
        expect(await page.evaluate("getComputedStyle(document.querySelector('[data-update-loader]')).display")).toBe("none");

        await page.evaluate(`document.querySelector('[data-update-form] button').click(); document.querySelector('[data-update-form]').requestSubmit(); true`);
        expect(await until(async () => await page.evaluate("!document.querySelector('[data-update-loader]').hidden"), 2000)).toBe(true);
        const during = await page.evaluate(`(() => { const bar = document.querySelector('[data-update-loader] progress'); return {
            indeterminate: bar.matches(':indeterminate'), width: bar.getBoundingClientRect().width, disabled: document.querySelector('[data-update-form] button').disabled,
            pill: ${pillVisible}, phase: document.querySelector('[data-update-phase]').textContent }; })()`);
        expect(during.indeterminate).toBe(true);
        expect(during.width).toBeGreaterThan(8);
        expect(during.disabled).toBe(true);
        expect(during.pill).toBe(false);           // one spinner, not two
        expect(["Updating Hyper…", "Restarting server…"]).toContain(during.phase);

        // Down for ~2.5 s, then the new process: the page recovers on its own.
        expect(await until(async () => (await page.evaluate("document.querySelector('[data-update-phase]')?.textContent")) === "Updated", 25_000)).toBe(true);
        expect(applyCalls).toBe(1);
        expect(ctx.state.serverStart).toBe(bootBefore + 1);
        const phases: string[] = JSON.parse(await page.evaluate("sessionStorage.getItem('__phases') || '[]'"));
        const at = (p: string) => phases.indexOf(p);
        expect(at("Updating Hyper…")).toBeGreaterThanOrEqual(0);
        expect(at("Restarting server…")).toBeGreaterThan(at("Updating Hyper…"));
        expect(at("Reconnecting…")).toBeGreaterThan(at("Restarting server…"));
        expect(at("Updated")).toBeGreaterThan(at("Reconnecting…"));
        const end = await page.evaluate(`({ spinner: document.querySelector('[data-update-loader] progress').getBoundingClientRect().width, error: document.querySelector('[data-update-error]').hidden, button: !!document.querySelector('[data-update-form]'), status: document.querySelector('main').textContent.includes('Hyper is up to date'), pill: ${pillVisible}, pillEver: sessionStorage.getItem('__pill') })`);
        expect(end.spinner).toBe(0);               // done: no spinner left
        expect(end.error).toBe(true);
        expect(end.button).toBe(false);            // the fresh page is current: nothing left to apply
        expect(end.status).toBe(true);
        expect(end.pill).toBe(false);
        expect(page.errors).toEqual([]);
    } finally { await page.close(); }
}, 60_000);
