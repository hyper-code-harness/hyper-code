import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasTestChrome } from "../test/chrome/headless";

test.skipIf(!hasTestChrome())("throwaway Chrome exits and removes its profile even when the worker dies before afterAll", async () => {
    const dir = mkdtempSync(join(tmpdir(), "test-chrome-owner-"));
    const worker = Bun.spawn({
        cmd: [process.execPath, "-e", `
            const { requireHeadlessChrome } = await import('./test/chrome/headless');
            const browser = await requireHeadlessChrome();
            console.log(browser.url);
            process.kill(process.pid, 'SIGKILL');
        `],
        cwd: join(import.meta.dir, ".."), env: { ...process.env, TMPDIR: dir }, stdout: "pipe", stderr: "inherit",
    });
    const url = (await new Response(worker.stdout).text()).trim();
    await worker.exited;
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const profiles = () => readdirSync(dir).filter(name => name.startsWith("hyper-chrome-"));
    const deadline = Date.now() + 5000;
    while (profiles().length && Date.now() < deadline) await Bun.sleep(50);
    expect(profiles()).toEqual([]);
    expect(await fetch(url + "/json/version", { signal: AbortSignal.timeout(500) }).then(() => true, () => false)).toBe(false);
    rmSync(dir, { recursive: true, force: true });
}, 20_000);
