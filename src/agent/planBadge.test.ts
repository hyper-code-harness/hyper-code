// The chat's plan in its message box: one small count ("2/4") after the goal's icon, and the to-do list it opens
// (agent.planPopup) — tasks are added, ticked, reordered and removed there.
import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

test("a chat's plan is one count in its message box; the popup is a to-do list: current task, queue, add field, finished at the bottom", async () => {
    const ctx: any = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    const id = agent.id;
    // Both as their models (docs/draw-functions.md): the words, the counts and the states, not the markup.
    const badge = () => ctx.fns.agent.planBadge({ agentId: id, onlyModel: true });
    const popup = (change: Record<string, unknown> = {}) => ctx.fns.agent.planPopup({ agentId: id, onlyModel: true, ...change });
    // The message box the element sits in, as its model (chat.composer gathers its parts' models).
    const box = () => ctx.fns.chat.composer({ agentId: id, onlyModel: true });
    // The tasks of the list as "status:title", in the plan's order (w.todo draws the finished ones folded at the bottom).
    const steps = (model: any) => model.todo.items.map((t: any) => `${t.status}:${t.title}`);

    // No plan: a quiet list icon that opens an empty list, and the popup invites to write the first task.
    expect(await badge()).toEqual({ agentId: id, status: "none", title: "No plan — click to add tasks" });
    expect((await box())!.plan).toEqual(await badge());
    expect(await popup()).toMatchObject({ title: "Plan", todo: {
        items: [], state: "waiting", summary: "", start: undefined, edit: undefined, placeholder: "Add the first task…",
        empty: "This chat has no plan yet. Write the tasks, then press Start — the agent takes them one by one.",
    } });

    await ctx.fns.session.plan({ agent, title: "Release", tasks: [
        { id: "build", title: "Build it", instructions: "Run the build and fix what breaks." },
        { id: "test", title: "Test it" },
        { id: "ship", title: "Ship it" },
    ] });
    // Working on the first task: a blue count, and the tooltip names the plan and the task.
    const working = await badge();
    expect(working).toEqual({ agentId: id, count: "0/3", tone: "info", status: "working", title: "Release · 0 of 3 tasks done · now: Build it — click to open" });
    // What the chat shows is exactly that model, drawn — nothing is added past it.
    expect(await ctx.fns.agent.planBadge({ agentId: id })).toBe(ctx.fns.agent.planBadgeDraw(working!));
    expect((await box())!.plan).toEqual(working);

    // The list: the current task carries its instructions and a running clock; it re-reads itself on the chat's
    // topic and sends its changes back to this function. Working: no Start button.
    const now = Date.now() + 5_000;
    let list = await popup({ now });
    expect(list).toMatchObject({ title: "Release", todo: {
        state: "working", summary: "0 of 3 done", start: undefined, edit: "Details", placeholder: "Add a task…", error: "", now,
        rpc: { method: "agent.planPopup", params: { agentId: id } }, topic: `agent:${id}`, attach: `/agent/${id}/plan/attach`,
    } });
    expect(list.todo.items).toEqual([
        { id: "build", title: "Build it", status: "active", note: "Run the build and fix what breaks.", since: expect.any(Number), time: undefined, files: [] },
        { id: "test", title: "Test it", status: "pending", note: undefined, since: undefined, time: undefined, files: [] },
        { id: "ship", title: "Ship it", status: "pending", note: undefined, since: undefined, time: undefined, files: [] },
    ]);
    // What the popup shows is exactly that model, drawn.
    expect(await (await ctx.fns.agent.planPopup({ agentId: id, now })).text()).toBe(ctx.fns.agent.planPopupDraw(list));

    // A task done: the count moves; the finished task keeps no instructions in the list.
    await ctx.fns.session.done({ agent, id: "build" });
    expect(await badge()).toMatchObject({ count: "1/3", tone: "info", title: "Release · 1 of 3 tasks done · now: Test it — click to open" });
    list = await popup();
    expect(steps(list)).toEqual(["done:Build it", "active:Test it", "pending:Ship it"]);
    expect(list.todo.items[0].note).toBeUndefined();
    expect(list.todo.summary).toMatch(/^1 of 3 done/);

    // The popup applies a change and answers with the new list: add, reorder, rename, remove.
    expect(steps(await popup({ action: "add", title: "Announce it" }))).toEqual(["done:Build it", "active:Test it", "pending:Ship it", "pending:Announce it"]);
    expect(await badge()).toMatchObject({ count: "1/4" });
    expect(steps(await popup({ action: "move", order: ["task-4", "ship"] }))).toEqual(["done:Build it", "active:Test it", "pending:Announce it", "pending:Ship it"]);
    expect(steps(await popup({ action: "rename", id: "task-4", title: "Announce <it>" }))).toEqual(["done:Build it", "active:Test it", "pending:Announce <it>", "pending:Ship it"]);
    expect(steps(await popup({ action: "remove", id: "task-4" }))).toEqual(["done:Build it", "active:Test it", "pending:Ship it"]);
    // A change that cannot be made is said in the list, which stays as it was.
    list = await popup({ action: "remove", id: "test" });
    expect(list.todo.error).toBe("Only a task that has not started can be removed");
    expect(steps(list)).toEqual(["done:Build it", "active:Test it", "pending:Ship it"]);

    // The current task ticked by hand while the agent is idle: the next one waits — a grey count, "Paused", and a
    // Continue button that tells the agent to take it.
    list = await popup({ action: "done", id: "test" });
    expect(steps(list)).toEqual(["done:Build it", "done:Test it", "active:Ship it"]);
    expect(list.todo).toMatchObject({ state: "waiting", start: "Continue" });
    expect(list.todo.summary).toMatch(/^Paused · 2 of 3 done/);
    expect(await badge()).toMatchObject({ count: "2/3", tone: "neutral", status: "paused", title: "Release · 2 of 3 tasks done · paused at: Ship it — click to open" });
    expect((await popup({ action: "start" })).todo).toMatchObject({ state: "working", start: undefined });
    expect(await badge()).toMatchObject({ count: "2/3", tone: "info", status: "working" });

    // All done: a green count.
    await ctx.fns.session.done({ agent, id: "ship" });
    expect(await badge()).toMatchObject({ count: "3/3", tone: "success", status: "done", title: "Release · 3 of 3 tasks done · all done — click to open" });
    list = await popup();
    expect(steps(list)).toEqual(["done:Build it", "done:Test it", "done:Ship it"]);
    expect(list.todo.state).toBe("done");
    expect(list.todo.summary).toMatch(/^All done/);
    // A finished task can be reopened: it becomes the current one and waits.
    expect(steps(await popup({ action: "reopen", id: "test" }))).toEqual(["done:Build it", "done:Ship it", "active:Test it"]);

    // Details opens the full plan editor (the agent inspector) on the canvas and closes the popup: no model, an
    // empty answer.
    expect(await popup({ action: "edit" })).toBeNull();
    expect(await (await ctx.fns.agent.planPopup({ agentId: id, action: "edit" })).text()).toBe("");
    expect(await ctx.fns.canvas.get({ agentId: id })).toMatchObject({ open: true });
    expect((await ctx.fns.canvas.list({ agentId: id })).map((t: any) => t.title)).toEqual(["Agent"]);

    // Removed: back to the quiet icon.
    await ctx.fns.session.removePlan({ agent, archive: true });
    expect(await badge()).toMatchObject({ status: "none" });
    // A chat that does not exist has no element, and its popup says so.
    expect(await ctx.fns.agent.planBadge({ agentId: "no-such-chat", onlyModel: true })).toBeNull();
    expect(await ctx.fns.agent.planBadge({ agentId: "no-such-chat" })).toBe("");
    expect(await ctx.fns.agent.planPopup({ agentId: "no-such-chat", onlyModel: true })).toEqual({ title: "Plan", problem: "No chat no-such-chat" });
});
