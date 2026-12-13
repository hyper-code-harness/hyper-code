// The chat's background-jobs badge and popup: count, list with tail, one job's log, Stop, and who may see them.
import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

const text = async (r: Response) => await r.text();
async function until(ctx: any, id: string, ms = 8000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        await ctx.fns.procs.db.run({ sql: "UPDATE jobs SET next_at = 0 WHERE id = ? AND status = 'running'", params: [id] });
        await ctx.fns.jobs.poll({});
        const j = await ctx.fns.jobs.get({ id });
        if (j.status !== "running") return j;
        await Bun.sleep(150);
    }
    throw new Error("job still running: " + id);
}
const as = (ctx: any, user: { id: string; role: "owner" | "member" }) => { const c = Object.create(ctx); c.session = { kind: "http", user }; return c; };

test("badge counts running jobs; popup lists them with a tail, shows one log, and Stop cancels without a message", async () => {
    const ctx: any = await mkTestCtx();
    ctx.state.registry.agent.wakeWorker = () => {};
    const a = await ctx.fns.agent.start({ model: "mock:test" });
    expect(await ctx.fns.jobs.badge({ agentId: a.id, onlyModel: true })).toEqual({ agentId: a.id, wake: { icon: "alarm", label: "No wake-ups — click to add one", idle: true } });
    const quick = await ctx.fns.jobs.start({ agentId: a.id, command: "echo finished-line; exit 4" });
    await until(ctx, quick.id);
    const long = await ctx.fns.jobs.start({ agentId: a.id, command: "echo started-line; sleep 30" });
    await Bun.sleep(400);
    // The badge as its model (docs/draw-functions.md), and once that the chat shows exactly that model, drawn.
    const badge = await ctx.fns.jobs.badge({ agentId: a.id, onlyModel: true });
    expect(badge).toEqual({ agentId: a.id, count: 1, label: "1 job running in the background — click to see or stop", wake: { icon: "alarm", label: "No wake-ups — click to add one", idle: true } });
    expect(await ctx.fns.jobs.badge({ agentId: a.id })).toBe(ctx.fns.jobs.badgeDraw(badge!));

    // The popup as its model: the running job first, with the last line of its output; then the finished one with its exit code.
    const list = await ctx.fns.jobs.popup({ agentId: a.id, onlyModel: true });
    expect(await text(await ctx.fns.jobs.popup({ agentId: a.id }))).toBe(ctx.fns.jobs.popupDraw(list));
    expect(list).toMatchObject({ agentId: a.id, title: "Background jobs · 1 running", rows: [
        { id: long.id, running: true, since: expect.any(Number), output: "started-line", tip: "started-line" },
        { id: quick.id, running: false, exit: "4", time: expect.any(String), output: "finished-line", tip: "" },
    ] });
    // One job: its badge and its whole log.
    expect(await ctx.fns.jobs.popup({ agentId: a.id, id: quick.id, onlyModel: true })).toMatchObject({ title: `Job ${quick.id}`, job: { id: quick.id, status: { text: "exit 4", tone: "danger" }, running: false, log: "finished-line" } });

    expect(await ctx.fns.jobs.popup({ agentId: a.id, stop: long.id, onlyModel: true })).toMatchObject({ title: "Background jobs", notice: `Stopped ${long.id}.` });
    expect((await ctx.fns.jobs.get({ id: long.id })).status).toBe("cancelled");
    expect(await ctx.fns.jobs.badge({ agentId: a.id })).not.toContain("hourglass");
    // a job of another chat cannot be opened or stopped through this one
    const b = await ctx.fns.agent.start({ model: "mock:test" });
    const other = await ctx.fns.jobs.start({ agentId: b.id, command: "sleep 30" });
    expect(await ctx.fns.jobs.popup({ agentId: a.id, stop: other.id, onlyModel: true })).toMatchObject({ notice: `No job ${other.id} in this chat.` });
    expect((await ctx.fns.jobs.get({ id: other.id })).status).toBe("running");
    await ctx.fns.jobs.cancel({ id: other.id });
}, 30_000);

test("a member sees the jobs of their own chats (and its team children), not someone else's; an owner sees all", async () => {
    const ctx: any = await mkTestCtx();
    const now = Date.now();
    for (const [id, role] of [["ann", "member"], ["bob", "member"]]) {
        await ctx.fns.procs.db.run({ sql: "insert into users (id, email, name, role, created_at, updated_at) values (?, ?, ?, ?, ?, ?) on conflict do nothing", params: [id, `${id}@x`, id, role, now, now] });
    }
    const a = await ctx.fns.agent.start({ model: "mock:test" });
    const child = await ctx.fns.agent.start({ model: "mock:test" });
    await ctx.fns.procs.db.run({ sql: "UPDATE agents SET created_by = 'ann' WHERE id = ?", params: [a.id] });
    await ctx.fns.procs.db.run({ sql: "UPDATE agents SET created_by = NULL, parent_id = ? WHERE id = ?", params: [a.id, child.id] });
    const ann = as(ctx, { id: "ann", role: "member" }), bob = as(ctx, { id: "bob", role: "member" }), boss = as(ctx, { id: "boss", role: "owner" });
    expect(await ann.fns.jobs.canSee({ agentId: a.id })).toBe(true);
    expect(await ann.fns.jobs.canSee({ agentId: child.id })).toBe(true);
    expect(await bob.fns.jobs.canSee({ agentId: a.id })).toBe(false);
    expect(await boss.fns.jobs.canSee({ agentId: a.id })).toBe(true);
    expect(await bob.fns.jobs.canSee({ agentId: "nope" })).toBe(false);
    expect(await bob.fns.jobs.popup({ agentId: a.id, onlyModel: true })).toEqual({ agentId: a.id, title: "Background jobs", problem: "Not your chat." });
    expect(await bob.fns.jobs.badge({ agentId: a.id, onlyModel: true })).toBeNull();
});
