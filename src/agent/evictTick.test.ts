import { beforeEach, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

let c: any;
beforeEach(async () => { c = await mkTestCtx(); c.state.agent ??= {}; });

test("on by default: a tick runs a pass without any setting written", async () => {
    let calls = 0;
    c.state.registry.agent.evictIdle = async () => { calls++; return { evicted: [], estBytesCached: 0 }; };
    expect((await c.fns.agent.evictTick({})).ran).toBe(true);
    expect(calls).toBe(1);
});

test("an explicit false turns it off: a tick evicts nothing", async () => {
    let calls = 0;
    c.state.registry.agent.evictIdle = async () => { calls++; return { evicted: [], estBytesCached: 0 }; };
    await c.fns.settings.set({ module: "agent", scopeType: "global", key: "cacheEviction", value: false });
    expect(await c.fns.agent.evictTick({})).toEqual({ ran: false, reason: "disabled" });
    expect(calls).toBe(0);
});

test("on: one pass with the configured window, a finite budget and a per-pass cap", async () => {
    let seen: any = null;
    c.state.registry.agent.evictIdle = async (_c: any, _s: any, o: any) => { seen = o; return { evicted: [{ id: "x" }], estBytesCached: 5e6 }; };
    await c.fns.settings.set({ module: "agent", scopeType: "global", key: "cacheEviction", value: true });
    await c.fns.settings.set({ module: "agent", scopeType: "global", key: "cacheIdleMinutes", value: 30 });
    expect(await c.fns.agent.evictTick({})).toEqual({ ran: true, evicted: 1, estMB: 5 });
    expect(seen).toMatchObject({ dryRun: false, maxIdleMs: 30 * 60_000, maxBytes: 2048e6, limit: 50 });
});

test("a tick while the previous pass still runs returns at once", async () => {
    let release: () => void = () => {};
    let calls = 0;
    c.state.registry.agent.evictIdle = async () => { calls++; await new Promise<void>((r) => { release = r; }); return { evicted: [], estBytesCached: 0 }; };
    await c.fns.settings.set({ module: "agent", scopeType: "global", key: "cacheEviction", value: true });
    const first = c.fns.agent.evictTick({});
    while (calls === 0) await Bun.sleep(5);
    expect(await c.fns.agent.evictTick({})).toEqual({ ran: false, reason: "busy" });
    release();
    expect((await first).ran).toBe(true);
    expect(calls).toBe(1);
    // The slot is free again: the next tick runs.
    c.state.registry.agent.evictIdle = async () => ({ evicted: [], estBytesCached: 0 });
    expect((await c.fns.agent.evictTick({})).ran).toBe(true);
});
