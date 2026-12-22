import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { mkTestCtx } from "../_testCtx.entry";

const line = (r: any) => JSON.stringify(r) + "\n";

async function setup() {
    const c: any = await mkTestCtx();
    const notes: any[] = [];
    c.state.registry.ui.notify = async (_c: any, _s: any, o: any) => { notes.push(o); };
    const busy = await c.fns.agent.start({ model: "mock:test", title: "ran eval" });
    const other = await c.fns.agent.start({ model: "mock:test", title: "bystander" });
    await c.fns.session.plan({ agent: busy, title: "work", tasks: [{ id: "a", title: "step a" }, { id: "b", title: "step b" }] });
    const now = Date.now();
    // The dead process held busy's turn; the bystander was only queued.
    await c.fns.procs.db.run({ sql: "UPDATE agents SET run_state='running', run_token='t1', run_started_at=?, run_heartbeat_at=? WHERE id=?", params: [now - 600_000, now - 600_000, busy.id] });
    await c.fns.procs.db.run({ sql: "UPDATE agents SET next_run_at=? WHERE id=?", params: [now - 1000, other.id] });
    const dir = mkdtempSync(`${tmpdir()}/stall-q-`);
    const file = `${dir}/stalls.ndjson`;
    return { c, busy, other, notes, file, now };
}

test("an agent that ran code when the previous process died stuck waits for its person; others go on", async () => {
    const { c, busy, other, notes, file, now } = await setup();
    const since = now - 30 * 60_000;
    writeFileSync(file,
        line({ type: "stall.started", pid: 999_001, since: since - 3_600_000, at: since - 3_598_000, suspects: [] })
        + line({ type: "stall.ended", pid: 999_001, since: since - 3_600_000, at: since - 3_590_000, durationMs: 10_000 })
        + line({ type: "stall.started", pid: 999_002, since, at: since + 1200, suspects: [
            { kind: "tool", label: "eval", agentId: busy.id, runId: "r1", codeHash: "c0de", startedAt: since - 5 },
            { kind: "http", label: "GET /agent/:id/statusbar", startedAt: since },
        ] })
        + line({ type: "stall.sample", pid: 999_002, since, at: since + 30_000, file: "/tmp/x.txt" })
        + "{\"type\":\"stall.ended\",\"pid\":99");                                     // cut by the kill
    const result = await c.fns.stall.quarantine({ file, now });
    expect(result.stall).toEqual({ pid: 999_002, since, lastSeenAt: since + 30_000 });
    expect(result.held).toEqual([busy.id]);

    const [row] = await c.fns.procs.db.select({ sql: "SELECT run_state, run_token, next_run_at FROM agents WHERE id = ?", params: [busy.id] });
    expect(row).toMatchObject({ run_state: "idle", run_token: null, next_run_at: null });
    const plan = (await c.fns.session.load({ id: busy.id })).scratchpad.plan;
    expect(plan.pausedAt).toBeGreaterThan(0);
    expect(plan.pauseReason).toBe("stall");
    expect(plan.tasks[0].activeSince).toBeNull();
    const events = await c.fns.session.getEvents({ id: busy.id });
    const card = events.find((e: any) => e.type === "stall_quarantine");
    expect(card).toMatchObject({ suspects: ["eval"], codeHash: "c0de" });
    const html = await c.fns.agent.renderEventHtml({ event: card, agentId: busy.id });
    expect(html).toContain("Hyper was restarted after hanging");
    expect(notes.map(n => n.agentId)).toEqual([busy.id]);

    const [rest] = await c.fns.procs.db.select({ sql: "SELECT next_run_at FROM agents WHERE id = ?", params: [other.id] });
    expect(Number(rest.next_run_at)).toBeGreaterThan(0);                               // the bystander still runs

    // A second boot over the same file holds nobody again.
    expect((await c.fns.stall.quarantine({ file, now })).held).toEqual([]);
});

test("a stall that ended, a file of this process or the setting off hold nobody", async () => {
    const { c, busy, file, now } = await setup();
    writeFileSync(file,
        line({ type: "stall.started", pid: 999_003, since: now - 5000, at: now - 3800, suspects: [{ kind: "tool", label: "eval", agentId: busy.id, startedAt: now - 5000 }] })
        + line({ type: "stall.ended", pid: 999_003, since: now - 5000, at: now - 2000, durationMs: 3000 })
        + line({ type: "stall.started", pid: process.pid, since: now - 1000, at: now - 500, suspects: [{ kind: "tool", label: "eval", agentId: busy.id, startedAt: now - 1000 }] }));
    expect(await c.fns.stall.quarantine({ file, now })).toEqual({ stall: null, held: [] });

    writeFileSync(file, line({ type: "stall.started", pid: 999_004, since: now - 9000, at: now - 7000, suspects: [{ kind: "turn", label: "build request", agentId: busy.id, startedAt: now - 9000 }] }));
    c.state.stall = { config: { quarantine: false } };
    expect(await c.fns.stall.quarantine({ file, now })).toEqual({ stall: null, held: [] });
    c.state.stall = undefined;
    expect((await c.fns.stall.quarantine({ file, now })).held).toEqual([busy.id]);     // a turn counts too
});
