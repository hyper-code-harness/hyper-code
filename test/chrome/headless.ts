// Headless Chrome for the test environment — never the developer's browser.
//
// Nothing starts a browser until a test asks for one: the preload and mkTestCtx point CDP_BROWSER_URL at a
// refused address, so a fast run (script/test.ts fast or a direct bun test) launches no Chrome at all.
//
// testChrome() — the browser for browser tests. In order: TEST_CHROME=off → none; HYPER_TEST_CHROME_URL or
// TEST_CHROME_PORT → that one (never :9222); otherwise the ONE machine-wide test Chrome of this account
// (sharedChrome): started on first use by a detached owner (test/chrome/shared-owner.ts), borrowed by every
// run of every agent, stopped by the owner 15 minutes after the last run is gone. Its state lives in
// ~/.hyper/test-chrome (HYPER_TEST_CHROME_DIR).
//
// newTab(cdp, url) — how a test opens a page: in its own BrowserContext (separate cookies, storage, cache),
// disposed by close() and by Chrome itself when the test process dies. Parallel runs on the shared browser
// never see each other's state. A test never closes the browser.
//
// startHeadlessChrome(): a private throwaway instance (temp profile, random port) for the rare test about a
// browser's own lifetime; stop() removes it.

import { mkdtempSync, existsSync, readFileSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir, homedir } from "node:os";

const CANDIDATES = [
    process.env.CHROME_BIN,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
].filter(Boolean) as string[];

const FLAGS = ["--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-gpu",
    "--disable-background-networking", "--disable-sync", "--mute-audio"];

/** Where tests reach Chrome when there is none: refused at once, never the developer's :9222. */
export const NO_CHROME_URL = "http://127.0.0.1:1";

const up = (url: string) => fetch(`${url}/json/version`, { signal: AbortSignal.timeout(1000) }).then(r => r.ok, () => false);

let shared: Promise<string | null> | undefined;

export function testChrome(): Promise<string | null> {
    return shared ??= (async () => {
        // TEST_CHROME=off: no browser for this run (a machine where Chrome cannot run or its port is unreachable).
        if (process.env.TEST_CHROME === "off") return null;
        // script/test.ts owns one disposable instance across all parallel workers.
        const suite = process.env.HYPER_TEST_CHROME_URL;
        if (suite === NO_CHROME_URL) return null;
        if (suite && /^http:\/\/127\.0\.0\.1:\d+$/.test(suite) && !suite.endsWith(':9222')) return suite;
        const port = Number(process.env.TEST_CHROME_PORT);
        if (Number.isInteger(port) && port > 0 && port <= 65535 && port !== 9222) {
            const url = `http://127.0.0.1:${port}`;
            if (await up(url)) return url;
        }
        return await sharedChrome();
    })();
}

/** Directory of the machine-wide test Chrome: state.json, leases/<pid>, owner.log. */
export function sharedChromeDir(): string {
    return process.env.HYPER_TEST_CHROME_DIR || join(homedir(), ".hyper", "test-chrome");
}

/**
 * The machine-wide test Chrome of this account: borrows the running one or starts it (one starter at a time,
 * by an atomic lock directory), and leaves a lease for this process so the owner keeps it while we live.
 * Never port 9222: Chrome picks its own free port. Returns null when no Chrome is installed.
 */
export async function sharedChrome(): Promise<string | null> {
    const bin = CANDIDATES.find(p => existsSync(p));
    if (!bin || process.env.TEST_CHROME === "off") return null;
    const dir = sharedChromeDir();
    mkdirSync(join(dir, "leases"), { recursive: true });
    // The lease first: an owner that is about to stop for idleness sees it on its next check.
    writeFileSync(join(dir, "leases", String(process.pid)), String(Date.now()));
    process.once("exit", () => { try { rmSync(join(dir, "leases", String(process.pid)), { force: true }); } catch {} });
    const lock = join(dir, "starting");
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
        const url = await runningShared(dir);
        if (url) return url;
        let mine = false;
        try { mkdirSync(lock); mine = true; } catch {
            // Someone else is starting it; a lock older than 30 s belongs to a starter that died.
            try { if (Date.now() - statSync(lock).mtimeMs > 30_000) rmSync(lock, { recursive: true, force: true }); } catch {}
        }
        if (mine) {
            try {
                if (!(await runningShared(dir))) {
                    const owner = Bun.spawn({
                        cmd: [process.execPath, join(import.meta.dir, "shared-owner.ts"), bin, dir, ...FLAGS],
                        stdio: ["ignore", "ignore", "ignore"], detached: true,
                    } as any);
                    owner.unref();
                    const until = Date.now() + 20_000;
                    while (Date.now() < until && !(await runningShared(dir))) await Bun.sleep(50);
                }
            } finally { rmSync(lock, { recursive: true, force: true }); }
        } else await Bun.sleep(100);
    }
    return await runningShared(dir);
}

async function runningShared(dir: string): Promise<string | null> {
    try {
        const state = JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
        const port = Number(state.port);
        if (!Number.isInteger(port) || port <= 0 || port === 9222) return null;
        const url = `http://127.0.0.1:${port}`;
        return await up(url) ? url : null;
    } catch { return null; }
}

export type TestTab = { id: string; webSocketDebuggerUrl: string; browserContextId: string; close: () => Promise<void> };

/**
 * Opens `url` in a new tab of a fresh BrowserContext of the Chrome at `cdp` — this test's own cookies,
 * storage and cache. close() disposes the context; if the process dies first, Chrome disposes it when the
 * browser connection drops. Same shape as /json/new's answer (id, webSocketDebuggerUrl) plus close().
 * opts.sameContextAs: open the page in another tab's context (tabs that must share storage); its close()
 * closes only that page.
 */
export async function newTab(cdp: string, url = "about:blank", opts: { sameContextAs?: TestTab } = {}): Promise<TestTab> {
    const version: any = await (await fetch(`${cdp}/json/version`)).json();
    const ws = new WebSocket(String(version.webSocketDebuggerUrl));
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = () => fail(new Error("test Chrome refused the browser connection")); });
    let n = 0;
    const pending = new Map<number, (m: any) => void>();
    ws.onmessage = e => { const m = JSON.parse(String(e.data)); pending.get(m.id)?.(m); pending.delete(m.id); };
    const send = (method: string, params: Record<string, unknown> = {}) => new Promise<any>((ok, fail) => {
        const id = ++n;
        pending.set(id, m => m.error ? fail(new Error(`${method}: ${m.error.message}`)) : ok(m.result));
        ws.send(JSON.stringify({ id, method, params }));
    });
    // A second tab of the SAME test (two tabs that must share storage) joins the first one's context.
    const shared = opts.sameContextAs;
    const { browserContextId } = shared ? { browserContextId: shared.browserContextId } : await send("Target.createBrowserContext", { disposeOnDetach: true });
    const { targetId } = await send("Target.createTarget", { url, browserContextId });
    const port = new URL(cdp).port;
    let closing: Promise<void> | undefined;
    return {
        id: targetId,
        browserContextId,
        webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/${targetId}`,
        close: () => closing ??= (async () => {
            if (shared) await send("Target.closeTarget", { targetId }).catch(() => undefined);
            else await send("Target.disposeBrowserContext", { browserContextId }).catch(() => undefined);
            ws.close();
        })(),
    };
}

export type HeadlessChrome = { url: string; stop: () => Promise<void> };

export function hasTestChrome(): boolean {
    return process.env.TEST_CHROME !== "off" && CANDIDATES.some(p => existsSync(p));
}

// Called in beforeAll, never at import: filtered tests may never run afterAll.
// The suite's browser for a test file: the shared one (or the one the run provides). stop() does nothing — a test
// never closes the browser other runs use; open pages with newTab() and close those.
export async function requireHeadlessChrome(): Promise<HeadlessChrome> {
    const url = await testChrome();
    if (!url) throw new Error("Test Chrome failed to start");
    return { url, stop: async () => {} };
}

export async function startHeadlessChrome(unrefOwner = false): Promise<HeadlessChrome | null> {
    const bin = CANDIDATES.find(p => existsSync(p));
    if (!bin || process.env.TEST_CHROME === "off") return null;
    const profile = mkdtempSync(join(tmpdir(), "hyper-chrome-"));
    // EOF on the owner's private pipe also covers a worker killed without JS cleanup.
    const owner = Bun.spawn({
        cmd: [process.execPath, join(import.meta.dir, "owner.ts"), bin, profile, ...FLAGS],
        stdin: "pipe", stdout: "ignore", stderr: "inherit",
    });
    if (unrefOwner) owner.unref();
    let stopping: Promise<void> | undefined;
    const stop = () => stopping ??= (async () => {
        owner.stdin.end();
        await owner.exited;
    })();
    let ready = false;
    try {
        const portFile = join(profile, "DevToolsActivePort");
        const deadline = Date.now() + 10_000;
        while (owner.exitCode === null && Date.now() < deadline) {
            if (existsSync(portFile)) {
                const port = Number(readFileSync(portFile, "utf8").split("\n")[0]);
                const url = `http://127.0.0.1:${port}`;
                if (port && await up(url)) {
                    ready = true;
                    return { url, stop };
                }
            }
            await Bun.sleep(25);
        }
        return null;
    } finally {
        if (!ready) await stop();
    }
}
