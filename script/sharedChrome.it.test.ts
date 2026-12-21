import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasTestChrome, newTab } from "../test/chrome/headless";

const ROOT = join(import.meta.dir, "..");
const ask = (dir: string) => Bun.spawn({
    cmd: [process.execPath, "-e", `const { sharedChrome } = await import('./test/chrome/headless'); console.log(await sharedChrome());`],
    cwd: ROOT, env: { ...process.env, HYPER_TEST_CHROME_DIR: dir, HYPER_TEST_CHROME_IDLE_MS: "5000" }, stdout: "pipe", stderr: "inherit",
});

test.skipIf(!hasTestChrome())("parallel runs borrow one test Chrome (never :9222); each tab has its own cookies; the owner stops it when idle", async () => {
    const dir = mkdtempSync(join(tmpdir(), "test-shared-chrome-"));
    try {
        const runs = [ask(dir), ask(dir), ask(dir)];
        const urls = await Promise.all(runs.map(async p => (await new Response(p.stdout).text()).trim()));
        expect(urls[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
        expect(urls[0]).not.toEndWith(":9222");
        expect(new Set(urls).size).toBe(1);
        const cdp = urls[0]!;

        const a = await newTab(cdp, "about:blank");
        const b = await newTab(cdp, "about:blank");
        expect(a.browserContextId).not.toBe(b.browserContextId);
        const evalIn = async (tab: { webSocketDebuggerUrl: string }, expression: string) => {
            const ws = new WebSocket(tab.webSocketDebuggerUrl);
            await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
            const r: any = await new Promise(ok => { ws.onmessage = e => ok(JSON.parse(String(e.data))); ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true } })); });
            ws.close();
            return r.result?.result?.value;
        };
        const page = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("<p>x</p>", { headers: { "content-type": "text/html" } }) });
        const at = `http://127.0.0.1:${page.port}/`;
        await evalIn(a, `location.href = ${JSON.stringify(at)}`); await evalIn(b, `location.href = ${JSON.stringify(at)}`);
        await Bun.sleep(300);
        await evalIn(a, `localStorage.setItem("k", "a"); document.cookie = "c=a"`);
        expect(await evalIn(b, `String(localStorage.getItem("k")) + "|" + document.cookie`)).toBe("null|");
        page.stop(true);

        // A test's close() removes its context only; the browser stays for the other runs.
        await a.close(); await b.close();
        const pages = await (await fetch(`${cdp}/json/list`)).json() as any[];
        expect(pages.some(t => t.id === a.id || t.id === b.id)).toBe(false);
        expect((await fetch(`${cdp}/json/version`)).ok).toBe(true);

        // No run left: the owner stops Chrome after the idle period and removes its state.
        const deadline = Date.now() + 20_000;
        let up = true;
        while (up && Date.now() < deadline) { await Bun.sleep(500); up = await fetch(`${cdp}/json/version`, { signal: AbortSignal.timeout(500) }).then(r => r.ok, () => false); }
        expect(up).toBe(false);
        expect(await Bun.file(join(dir, "state.json")).exists()).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
}, 60_000);
