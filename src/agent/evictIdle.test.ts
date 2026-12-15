import { beforeEach, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

let c: any;
const NOW = Date.now();
const OLD = NOW - 60 * 60_000;

async function idleAgent(title: string, opts: { updatedAt?: number } = {}) {
    const a = await c.fns.agent.start({ model: "mock:test", title });
    await c.fns.session.appendMessage({ id: a.id, message: { role: "user", content: `hello ${title} ` + "x".repeat(5000) } });
    await idle(a.id, opts.updatedAt ?? OLD);
    const live = await c.fns.session.load({ id: a.id });
    c.state.agent[a.id] = live;
    // Creating it handed the object out just now; this agent stands for one last used long ago.
    const marks = c.state.session?.live;
    marks?.handedAt?.delete(a.id);
    marks?.touchedAt?.delete(a.id);
    return live;
}

// Age an agent: its stored messages and events get the given time, its run state goes idle.
async function idle(id: string, at: number) {
    await c.fns.procs.db.run({ sql: "UPDATE agents SET run_state='idle', run_token=NULL, next_run_at=NULL, created_at=?, updated_at=? WHERE id=?", params: [at, at, id] });
    await c.fns.procs.db.run({ sql: "UPDATE messages SET ts=? WHERE agent_id=?", params: [at, id] });
    await c.fns.procs.db.run({ sql: "UPDATE events SET ts=? WHERE agent_id=?", params: [at, id] });
}

beforeEach(async () => {
    c = await mkTestCtx();
    c.state.agent ??= {};
});

test("a dry run reports idle agents and removes nothing", async () => {
    const a = await idleAgent("a");
    const r = await c.fns.agent.evictIdle({ now: NOW });
    expect(r.dryRun).toBe(true);
    expect(r.evicted.map((e: any) => e.id)).toEqual([a.id]);
    expect(c.state.agent[a.id]).toBe(a);
});

test("an idle agent is dropped from memory and reads back from the database the same", async () => {
    const a = await idleAgent("a");
    const before = { msgs: a.messages.map((m: any) => [m.idx, m.content]), scratchpad: a.scratchpad };
    const r = await c.fns.agent.evictIdle({ dryRun: false, now: NOW });
    expect(r.evicted.map((e: any) => e.id)).toEqual([a.id]);
    expect(c.state.agent[a.id]).toBeUndefined();
    const back = await c.fns.session.load({ id: a.id });
    expect(back.messages.map((m: any) => [m.idx, m.content])).toEqual(before.msgs);
    expect(back.scratchpad).toEqual(before.scratchpad);
});

test("busy, queued, recent and unsaved agents stay in memory", async () => {
    const running = await idleAgent("running");
    await c.fns.procs.db.run({ sql: "UPDATE agents SET run_state='running', run_token='t' WHERE id=?", params: [running.id] });
    const queued = await idleAgent("queued");
    await c.fns.procs.db.run({ sql: "UPDATE agents SET next_run_at=? WHERE id=?", params: [NOW + 1000, queued.id] });
    const recent = await idleAgent("recent", { updatedAt: NOW - 60_000 });
    const streaming = await idleAgent("streaming");
    streaming.isStreaming = true;
    const subscribed = await idleAgent("subscribed");
    subscribed.subscribers.add(() => {});
    const unsaved = await idleAgent("unsaved");
    unsaved.scratchpad = { ...unsaved.scratchpad, notSaved: 1 };
    const tool = await idleAgent("tool");
    (c.state.toolRuns ??= new Map()).set("run-1", { id: "run-1", agentId: tool.id });

    const r = await c.fns.agent.evictIdle({ dryRun: false, now: NOW });
    expect(r.evicted).toEqual([]);
    for (const a of [running, queued, recent, streaming, subscribed, unsaved, tool]) expect(c.state.agent[a.id]).toBe(a);
    expect(r.skipped).toMatchObject({ "db-running": 1, "db-queued": 1, recent: 1, streaming: 1, subscribers: 1, "scratchpad-unsaved": 1, "tool-in-flight": 1 });
});

test("an agent replaced or written to while the check awaited the database stays", async () => {
    const a = await idleAgent("a");
    const b = await idleAgent("b");
    const select = c.state.registry.procs.db.select;
    let calls = 0;
    c.state.registry.procs.db.select = async (cc: any, s: any, o: any) => {
        const rows = await select(cc, s, o);
        // The second read is the re-check right before removal: change things under it.
        if (o.sql.startsWith("SELECT id, run_state, run_token, next_run_at,\n") && ++calls === 1) {
            c.state.agent[a.id] = { ...a };
            b.messages = [...b.messages, { idx: 999, role: "user", content: "new" }];
        }
        return rows;
    };
    const r = await c.fns.agent.evictIdle({ dryRun: false, now: NOW });
    expect(r.evicted).toEqual([]);
    expect(r.skipped).toMatchObject({ "replaced-during-check": 1, "changed-during-check": 1 });
    expect(c.state.agent[b.id]).toBe(b);
});

test("a claim that lands while the check awaited the database keeps the agent", async () => {
    const a = await idleAgent("a");
    const select = c.state.registry.procs.db.select;
    c.state.registry.procs.db.select = async (cc: any, s: any, o: any) => {
        if (o.sql.startsWith("SELECT id, run_state, run_token, next_run_at,\n")) {
            await c.fns.procs.db.run({ sql: "UPDATE agents SET run_state='running', run_token='t2' WHERE id=?", params: [a.id] });
        }
        return select(cc, s, o);
    };
    const r = await c.fns.agent.evictIdle({ dryRun: false, now: NOW });
    expect(r.evicted).toEqual([]);
    expect(r.skipped["db-changed-during-check"]).toBe(1);
    expect(c.state.agent[a.id]).toBe(a);
});

test("a fork keeps its parent's prefix after the parent is evicted", async () => {
    const parent = await idleAgent("parent");
    const fork = await c.fns.session.fork({ id: parent.id });
    const forkId = fork?.id ?? fork;
    await idle(forkId, OLD);
    const before = (await c.fns.session.getFullMessages({ id: forkId })).map((m: any) => m.content);
    await c.fns.agent.evictIdle({ dryRun: false, now: NOW, ids: [parent.id] });
    expect(c.state.agent[parent.id]).toBeUndefined();
    const after = (await c.fns.session.getFullMessages({ id: forkId })).map((m: any) => m.content);
    expect(after).toEqual(before);
    expect(after.some((x: string) => String(x).startsWith("hello parent"))).toBe(true);
});

test("limit evicts the largest agents first", async () => {
    const small = await idleAgent("small");
    const big = await idleAgent("big");
    await c.fns.session.appendMessage({ id: big.id, message: { role: "user", content: "y".repeat(200_000) } });
    await idle(big.id, OLD);
    c.state.agent[big.id] = await c.fns.session.load({ id: big.id });
    const r = await c.fns.agent.evictIdle({ dryRun: false, now: NOW, limit: 1 });
    expect(r.evicted.map((e: any) => e.id)).toEqual([big.id]);
    expect(c.state.agent[small.id]).toBe(small);
});

test("a bulk row update does not count as activity; a new message does", async () => {
    const a = await idleAgent("a");
    const b = await idleAgent("b");
    await c.fns.procs.db.run({ sql: "UPDATE agents SET updated_at=?", params: [NOW] });
    await c.fns.session.appendMessage({ id: b.id, message: { role: "user", content: "fresh" }, ts: NOW - 1000 });
    const r = await c.fns.agent.evictIdle({ now: NOW });
    expect(r.evicted.map((e: any) => e.id)).toEqual([a.id]);
    expect(r.skipped.recent).toBe(1);
});

test("concurrent loads of an evicted agent share one database read and one object", async () => {
    const a = await idleAgent("a");
    await c.fns.agent.evictIdle({ dryRun: false, now: NOW });
    expect(c.state.agent[a.id]).toBeUndefined();
    const load = c.state.registry.session.load;
    let reads = 0;
    c.state.registry.session.load = async (cc: any, s: any, o: any) => { reads++; await Bun.sleep(20); return load(cc, s, o); };
    const [x, y, z] = await Promise.all([1, 2, 3].map(() => c.fns.agent.getLive({ id: a.id })));
    expect(reads).toBe(1);
    expect(x).toBe(y);
    expect(y).toBe(z);
    expect(c.state.agent[a.id]).toBe(x);
});

test("a reference handed out while the check awaited the database keeps the agent", async () => {
    const a = await idleAgent("a");
    const select = c.state.registry.procs.db.select;
    let held: any = null;
    c.state.registry.procs.db.select = async (cc: any, s: any, o: any) => {
        if (o.sql.startsWith("SELECT id, run_state, run_token, next_run_at,\n")) held = await c.fns.agent.getLive({ id: a.id, touch: false });
        return select(cc, s, o);
    };
    const r = await c.fns.agent.evictIdle({ dryRun: false, now: Date.now() + 2 * 60 * 60_000 });
    expect(held).toBe(a);
    expect(r.evicted).toEqual([]);
    expect(r.skipped["used-during-check"]).toBe(1);
    expect(c.state.agent[a.id]).toBe(a);
});

test("an open chat keeps the agent; a background poll does not", async () => {
    const opened = await idleAgent("opened");
    const polled = await idleAgent("polled");
    const later = Date.now() + 5 * 60_000;
    await c.fns.agent.getLive({ id: opened.id });
    await c.fns.agent.getLive({ id: polled.id, touch: false });
    const r = await c.fns.agent.evictIdle({ now: later, maxIdleMs: 10 * 60_000, graceMs: 60_000 });
    expect(r.evicted.map((e: any) => e.id)).toEqual([polled.id]);
    expect(r.skipped.recent).toBe(1);
});

test("above maxBytes the least recently used idle agents go first, even inside the idle window", async () => {
    const older = await idleAgent("older", { updatedAt: NOW - 10 * 60_000 });
    const newer = await idleAgent("newer", { updatedAt: NOW - 5 * 60_000 });
    const r0 = await c.fns.agent.evictIdle({ now: NOW });
    expect(r0.evicted).toEqual([]);
    const r = await c.fns.agent.evictIdle({ now: NOW, maxBytes: r0.estBytesCached - 1 });
    expect(r.evicted.map((e: any) => e.id)).toEqual([older.id]);
    expect(r.skipped.recent).toBe(1);
    expect(newer.id in c.state.agent).toBe(true);
});

test("a background poll every few seconds does not pin a session; a real use does", async () => {
    const polled = await idleAgent("polled");
    const used = await idleAgent("used");
    for (let i = 0; i < 5; i++) {
        await c.fns.agent.getLive({ id: polled.id, touch: false });
        await Bun.sleep(5);
    }
    await c.fns.agent.getLive({ id: used.id });
    const r = await c.fns.agent.evictIdle({ now: Date.now() + 1000, graceMs: 60_000 });
    expect(r.evicted.map((e: any) => e.id)).toEqual([polled.id]);
    expect(r.skipped["in-use"]).toBe(1);
});
