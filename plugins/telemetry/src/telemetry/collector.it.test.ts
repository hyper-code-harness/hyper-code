// Integration: the collector runs in a real Bun Worker and spawns real
// processes (ps, sleep), so this is an .it test.
import { expect, test, describe, afterEach } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import collectorStart from "./collectorStart";
import collectorSnapshot from "./collectorSnapshot";
import collectorPowerlog from "./collectorPowerlog";

const KEY = Symbol.for("hyper.telemetry.collector");
const dirs: string[] = [];

async function makeCtx() {
    const dir = await mkdtemp(join(tmpdir(), "tele-collector-"));
    dirs.push(dir);
    const refreshed: string[] = [];
    const ctx: any = {
        fns: {
            procs: {
                config: { resolve: () => ({ processSampleMs: 60_000, processTopN: 5, processTopEnabled: false, processRetentionDays: 8 }) },
                project: { runtimeDir: () => dir },
                log: { warn: () => undefined },
                events: { refresh: ({ topic }: any) => { refreshed.push(topic); } },
            },
            telemetry: { processDir: () => dir },
        },
    };
    const bind = (fn: any) => (opts: any = {}) => fn(ctx, null, opts);
    Object.assign(ctx.fns.telemetry, {
        collectorStart: bind(collectorStart), collectorSnapshot: bind(collectorSnapshot), collectorPowerlog: bind(collectorPowerlog),
    });
    return { ctx, dir, refreshed };
}

/** Largest delay of a 10 ms timer while `ms` pass: how blocked the main thread was. */
async function maxLag(ms: number) {
    let worst = 0, last = performance.now();
    const t = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last - 10); last = now; }, 10);
    await Bun.sleep(ms);
    clearInterval(t);
    return worst;
}

async function waitFile(path: string, ms = 8000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        try { return JSON.parse(await readFile(path, "utf8")); } catch { await Bun.sleep(50); }
    }
    throw new Error(`no ${path} after ${ms} ms`);
}

afterEach(async () => {
    const slot = (globalThis as any)[KEY];
    if (slot) { slot.worker.terminate(); (globalThis as any)[KEY] = undefined; }
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

describe("telemetry collector worker", () => {
    test("writes a snapshot with the process list and Hyper's own RSS", async () => {
        const { ctx, dir } = await makeCtx();
        await ctx.fns.telemetry.collectorStart({});
        const snap = await waitFile(`${dir}/snapshot.json`);
        expect(snap.at).toBeGreaterThan(0);
        expect(snap.hyper.pid).toBe(process.pid);
        expect(snap.hyper.osRss).toBeGreaterThan(0);
        expect(snap.minute).toBeNull(); // one reading: no interval to charge yet
    });

    test("a slow collection never blocks the main thread or the reader", async () => {
        const { ctx, dir } = await makeCtx();
        // every attempt sleeps 3 s inside the worker before reading
        await ctx.fns.telemetry.collectorStart({ test: { delayMs: 3000 } });
        const t0 = performance.now();
        const first = await ctx.fns.telemetry.collectorSnapshot({ kick: true });
        const readMs = performance.now() - t0;
        expect(first.running).toBe(true);
        expect(first.snapshot).toBeNull(); // nothing yet — and we did not wait for it
        expect(readMs).toBeLessThan(50);
        const lag = await maxLag(1500);
        expect(lag).toBeLessThan(100);
        const snap = await waitFile(`${dir}/snapshot.json`, 10_000);
        expect(snap.tookMs).toBeGreaterThanOrEqual(3000);
    });

    test("a hung ps is killed by the timeout and reported, not waited on", async () => {
        const { ctx, dir } = await makeCtx();
        await ctx.fns.telemetry.collectorStart({ timeoutMs: 300, test: { cmds: { ps: ["sleep", "30"], ioreg: ["sleep", "30"] } } });
        const t0 = Date.now();
        const snap = await waitFile(`${dir}/snapshot.json`);
        expect(Date.now() - t0).toBeLessThan(5000);
        expect(snap.ok).toBe(false);
        expect(snap.errors).toContain("ps: timeout");
        expect(snap.hyper.osRss).toBeNull();
    });

    test("on failure the last good snapshot stays, with the time it was read", async () => {
        const { dir } = await makeCtx();
        const worker = new Worker(resolve(import.meta.dir, "collector.entry.ts"));
        const base = { dir, diskPath: dir, everyMs: 600_000, timeoutMs: 2000, topN: 5, topEnabled: false, retentionDays: 8, hyperPid: process.pid };
        const next = () => new Promise<any>(r => { worker.onmessage = (e: MessageEvent) => { if (e.data?.type === "snapshot") r(e.data); }; });
        try {
            let msg = next();
            worker.postMessage({ type: "init", cfg: base });
            await msg;
            const good = JSON.parse(await readFile(`${dir}/snapshot.json`, "utf8"));
            expect(good.ok || good.errors.every((e: string) => !e.startsWith("ps"))).toBe(true);
            msg = next();
            worker.postMessage({ type: "init", cfg: { ...base, timeoutMs: 200, cmds: { ps: ["sleep", "30"] } } });
            await msg;
            const bad = JSON.parse(await readFile(`${dir}/snapshot.json`, "utf8"));
            expect(bad.ok).toBe(false);
            expect(bad.errors).toContain("ps: timeout");
            expect(bad.at).toBe(good.at); // data time unchanged
            expect(bad.attemptAt).toBeGreaterThan(good.attemptAt);
            expect(bad.hyper.osRss).toBe(good.hyper.osRss);
        } finally { worker.terminate(); }
    });

    test("never two collectors: a second start replaces the first worker", async () => {
        const { ctx } = await makeCtx();
        const a = await ctx.fns.telemetry.collectorStart({});
        const first = (globalThis as any)[KEY].worker;
        const b = await ctx.fns.telemetry.collectorStart({});
        expect(a.replaced).toBe(false);
        expect(b.replaced).toBe(true);
        expect((globalThis as any)[KEY].worker).not.toBe(first);
        const c = await ctx.fns.telemetry.collectorStart({ stop: true });
        expect(c).toMatchObject({ running: false, replaced: true });
        expect((globalThis as any)[KEY]).toBeUndefined();
    });

    test("Powerlog goes through the worker and answers with a reason when it is down", async () => {
        const { ctx } = await makeCtx();
        expect(await ctx.fns.telemetry.collectorPowerlog({ fromMs: 0, toMs: 1 })).toEqual({ available: false, reason: "collector is not running" });
        await ctx.fns.telemetry.collectorStart({});
        const r = await ctx.fns.telemetry.collectorPowerlog({ fromMs: Date.now() - 3_600_000, toMs: Date.now(), timeoutMs: 5000 });
        expect(typeof r.available).toBe("boolean");
    });
});
