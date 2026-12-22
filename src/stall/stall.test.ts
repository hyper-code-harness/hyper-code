import { afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { mkTestCtx } from "../_testCtx.entry";
import start from "./$start";
import stop from "./$stop";

let c: any;
afterEach(async () => { if (c) await stop(c, null, {}); c = null; });

async function boot(env: Record<string, string> = {}) {
    c = await mkTestCtx({ env });
    const dir = mkdtempSync(`${tmpdir()}/stall-test-`);
    c.state.registry.procs.project.runtimeDir = () => dir;
    await start(c, null, {});
    return c;
}

test("a mark fills a slot of its kind, done frees it, a full kind counts overflow", async () => {
    await boot();
    const tools = [0, 1, 2, 3].map(i => c.fns.stall.mark({ kind: "tool", label: `eval ${i}`, agentId: "ab", runId: `r${i}`, codeHash: "c0de" }));
    expect(tools).toEqual([0, 1, 2, 3]);
    expect(c.fns.stall.mark({ kind: "tool", label: "one too many" })).toBe(-1);
    expect(c.fns.stall.current({}).overflow).toBe(1);
    const http = c.fns.stall.mark({ kind: "http", label: "GET /agent/:id/statusbar" });
    expect(http).toBe(4);
    const running = c.fns.stall.current({}).running;
    expect(running.map((s: any) => s.label)).toEqual(["eval 0", "eval 1", "eval 2", "eval 3", "GET /agent/:id/statusbar"]);
    expect(running[0]).toMatchObject({ kind: "tool", agentId: "ab", runId: "r0", codeHash: "c0de" });
    for (const t of [...tools, http]) c.fns.stall.done({ token: t });
    c.fns.stall.done({ token: -1 });
    expect(c.fns.stall.current({}).running).toEqual([]);
    // The seqlock generation is even again after every write: the watcher would read a whole slot.
    const st = c.state.stall;
    for (let slot = 0; slot < 5; slot++) expect(st.i32[(st.layout.headerBytes + slot * st.layout.slotBytes) >> 2] % 2).toBe(0);
});

test("the watchdog can be switched off; marks are then free no-ops", async () => {
    await boot({ STALL_ENABLED: "false" });
    expect(c.fns.stall.current({}).enabled).toBe(false);
    expect(c.fns.stall.mark({ kind: "tool", label: "eval" })).toBe(-1);
});

test("an eval that keeps the process stuck past the limit is stopped once and its chat is told; bash beside it is not", async () => {
    await boot({ STALL_ABORT_SUSPECT_AFTER_MS: "3000" });
    const agent = await c.fns.agent.start({ model: "mock:test" });
    const aborted: string[] = [];
    c.state.registry.tools.abortRun = (_c: any, _s: any, o: any) => { aborted.push(o.id); return { id: o.id }; };
    c.state.registry.ui.notify = async () => {};
    const started = (since: number) => ({ type: "stall.started", since, at: since + 1000, durationMs: 1000, pid: 1,
        suspects: [{ kind: "tool", label: "eval", agentId: agent.id, runId: "run-1", startedAt: since }, { kind: "tool", label: "bash", agentId: agent.id, runId: "run-2", startedAt: since }, { kind: "http", label: "GET /", startedAt: since }] });
    const ended = (since: number, durationMs: number) => ({ type: "stall.ended", since, at: since + durationMs, durationMs, pid: 1 });
    await c.fns.stall.onRecord({ record: started(1) });
    expect((await c.fns.stall.onRecord({ record: ended(1, 2000) })).stopped).toEqual([]);
    await c.fns.stall.onRecord({ record: started(5000) });
    expect((await c.fns.stall.onRecord({ record: ended(5000, 1500) })).stopped).toEqual(["run-1"]);
    await c.fns.stall.onRecord({ record: started(9000) });
    expect((await c.fns.stall.onRecord({ record: ended(9000, 5000) })).stopped).toEqual([]);
    expect(aborted).toEqual(["run-1"]);
    const events = await c.fns.session.getEvents({ id: agent.id });
    expect(events.filter((e: any) => e.type === "stall_stopped").map((e: any) => [e.tool, e.heldMs])).toEqual([["eval", 3500]]);
    // Two evals at once: the culprit is unknown, nothing is stopped.
    const two = { type: "stall.started", since: 20000, at: 21000, pid: 1, suspects: [
        { kind: "tool", label: "eval", runId: "a", startedAt: 1 }, { kind: "tool", label: "eval", runId: "b", startedAt: 1 }] };
    await c.fns.stall.onRecord({ record: two });
    expect((await c.fns.stall.onRecord({ record: ended(20000, 60000) })).stopped).toEqual([]);
});

test("stall.list reads the records file, skips a cut line and filters by time", async () => {
    await boot();
    const file = c.state.stall.file;
    await Bun.write(file, [
        JSON.stringify({ type: "stall.started", since: 10, at: 1100, pid: 1 }),
        JSON.stringify({ type: "stall.ended", since: 10, at: 2600, durationMs: 2590, pid: 1 }),
        '{"type":"stall.sta',
        "",
    ].join("\n"));
    expect((await c.fns.stall.list({})).map((r: any) => r.type)).toEqual(["stall.started", "stall.ended"]);
    expect((await c.fns.stall.list({ since: 2000 })).map((r: any) => r.durationMs)).toEqual([2590]);
});

test("lag reports max and p99 of heartbeat lateness and resets on request", async () => {
    await boot();
    c.state.stall.lag = { maxMs: 0, samples: [] };
    for (let i = 0; i < 100; i++) c.state.stall.lag.samples.push(i === 99 ? 400 : 1);
    c.state.stall.lag.maxMs = 400;
    expect(c.fns.stall.lag({ reset: true })).toEqual({ maxMs: 400, p99Ms: 400 });
    expect(c.fns.stall.lag({})).toEqual({ maxMs: 0, p99Ms: 0 });
});
