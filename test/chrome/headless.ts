// Headless Chrome for the test environment — never the developer's browser.
//
// script/test.ts shares a disposable Chrome across its workers. Direct bun test
// owns one per process. An explicitly provisioned TEST_CHROME_PORT is borrowed,
// never stopped. Tests without Chrome must never fall back to the user's :9222.
//
// startHeadlessChrome(): a private throwaway instance (temp profile, random
// port) for a test that wants a browser of its own; stop() removes it.

import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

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
        // Direct bun test: let worker exit close the pipe, not vice versa.
        const chrome = await startHeadlessChrome(true);
        return chrome?.url ?? null;
    })();
}

export type HeadlessChrome = { url: string; stop: () => Promise<void> };

export function hasTestChrome(): boolean {
    return process.env.TEST_CHROME !== "off" && CANDIDATES.some(p => existsSync(p));
}

// Called in beforeAll, never at import: filtered tests may never run afterAll.
export async function requireHeadlessChrome(): Promise<HeadlessChrome> {
    const chrome = await startHeadlessChrome();
    if (!chrome) throw new Error("Test Chrome failed to start");
    return chrome;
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
