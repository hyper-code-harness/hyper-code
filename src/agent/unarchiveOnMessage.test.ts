import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

// Writing to an archived agent brings it back: the chat POST, agent.message and agent.ask unarchive it before the
// turn is stored, so it loads again and the worker can claim it. System notifications (agent.deliver) do not.
const archivedAt = async (ctx: any, id: string) => (await ctx.fns.procs.db.select({ sql: "SELECT archived_at, next_run_at FROM agents WHERE id = ?", params: [id] }))[0];
const setup = async () => {
    const ctx: any = await mkTestCtx();
    ctx.state.registry.agent.wakeWorker = () => {};
    const a = await ctx.fns.agent.start({ model: "mock:echo", title: "Sleeper" });
    await ctx.fns.session.save({ agent: a });
    const archive = async (id = a.id) => { delete ctx.state.agent?.[id]; await ctx.fns.session.archive({ id }); };
    return { ctx, a, archive };
};

test("a chat message to an archived agent unarchives it, stores the turn and queues the run", async () => {
    const { ctx, a, archive } = await setup();
    await archive();
    expect((await archivedAt(ctx, a.id)).archived_at).not.toBeNull();
    expect(await ctx.fns.session.load({ id: a.id })).toBeNull();
    const post = (text: string) => ctx.fns.agent.acceptMessage({ req: new Request(`http://localhost/agent/${a.id}?debounceSeconds=0`, { method: "POST", headers: { "content-type": "text/plain" }, body: text }), params: { id: a.id } });
    // An empty message is refused and wakes nobody.
    expect((await post("  ")).status).toBe(400);
    expect((await archivedAt(ctx, a.id)).archived_at).not.toBeNull();
    const res: Response = await post("are you there?");
    expect(res.status).toBe(200);
    const row = await archivedAt(ctx, a.id);
    expect(row.archived_at).toBeNull();
    expect(Number(row.next_run_at)).toBeGreaterThan(0);                       // the worker will claim it
    expect(await ctx.fns.session.load({ id: a.id })).not.toBeNull();
    expect((await ctx.fns.session.getMessages({ id: a.id })).at(-1)).toMatchObject({ role: "user", content: "are you there?" });
    // An agent that does not exist is still a 404, and nothing is created.
    const missing: Response = await ctx.fns.agent.acceptMessage({ req: new Request("http://localhost/agent/nobody", { method: "POST", body: "hi" }), params: { id: "nobody" } });
    expect(missing.status).toBe(404);
});

test("agent.message and agent.unarchiveOnMessage: an archived target comes back; deliver leaves it archived", async () => {
    const { ctx, a, archive } = await setup();
    const b = await ctx.fns.agent.start({ model: "mock:echo", title: "Sender" });
    await ctx.fns.session.save({ agent: b });
    expect(await ctx.fns.agent.unarchiveOnMessage({ id: a.id })).toEqual({ unarchived: false });   // not archived: nothing to do
    expect(await ctx.fns.agent.unarchiveOnMessage({ id: "nobody" })).toEqual({ unarchived: false });
    await archive();
    // A system notification reaches an archived agent without waking it.
    await ctx.fns.agent.deliver({ to: a.id, type: "t", text: "job finished" });
    expect((await archivedAt(ctx, a.id)).archived_at).not.toBeNull();
    const res = await ctx.fns.agent.message({ agent: b, to: a.id, text: "wake up" });
    expect(res).toMatchObject({ delivered: true, to: a.id });
    const row = await archivedAt(ctx, a.id);
    expect(row.archived_at).toBeNull();
    expect(Number(row.next_run_at)).toBeGreaterThan(0);
    expect(String((await ctx.fns.session.getMessages({ id: a.id })).at(-1).content)).toContain("wake up");
    // A hidden internal agent is refused before anything is unarchived.
    await archive();
    await ctx.fns.procs.db.run({ sql: "UPDATE agents SET visibility = 'hidden' WHERE id = ?", params: [a.id] });
    await expect(ctx.fns.agent.message({ agent: b, to: a.id, text: "x" })).rejects.toThrow(/hidden/);
    expect((await archivedAt(ctx, a.id)).archived_at).not.toBeNull();
    await expect(ctx.fns.agent.message({ agent: b, to: "nobody", text: "x" })).rejects.toThrow(/not found/);
});
