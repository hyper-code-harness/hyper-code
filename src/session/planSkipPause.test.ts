import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

// How an agent closes a plan task it will not finish (session.skip) and how it stops a plan it is stuck on
// (session.pausePlan). When the reminder that asks for one of them comes is agent/planReminder.test.ts.
async function setup(tasks = ["a", "b", "c"]) {
    const ctx: any = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    await ctx.fns.session.plan({ agent, title: "Work", tasks: tasks.map(id => ({ id, title: id.toUpperCase() })) });
    const statuses = () => agent.scratchpad.plan.tasks.map((t: any) => `${t.id}:${t.status}`);
    const events = async (type: string) => (await ctx.fns.session.getEvents({ id: agent.id })).filter((e: any) => e.type === type);
    return { ctx, agent, statuses, events };
}

describe("session.skip", () => {
    test("closes the active task with a reason and starts the next; a skipped task is not done", async () => {
        const h = await setup();
        const r = await h.ctx.fns.session.skip({ agent: h.agent, id: "a", reason: "no access to the database" });
        expect(r).toMatchObject({ ok: true, alreadySkipped: false, skipped: { id: "a", reason: "no access to the database" }, next: { id: "b" }, complete: false, progress: { done: 0, skipped: 1, total: 3 } });
        expect(h.statuses()).toEqual(["a:skipped", "b:active", "c:pending"]);
        expect(h.agent.scratchpad.plan.tasks[0].skipReason).toBe("no access to the database");
        expect(await h.events("plan_task_skipped")).toMatchObject([{ taskId: "a", reason: "no access to the database" }]);
        // Twice is the same answer, and done refuses a task that was skipped.
        expect((await h.ctx.fns.session.skip({ agent: h.agent, id: "a", reason: "again" })).alreadySkipped).toBe(true);
        expect(await h.events("plan_task_skipped")).toHaveLength(1);
        await expect(h.ctx.fns.session.done({ agent: h.agent, id: "a" })).rejects.toThrow("skipped");
    });

    test("a queued task can be skipped ahead of time; the current one stays current", async () => {
        const h = await setup();
        await h.ctx.fns.session.skip({ agent: h.agent, id: "b", reason: "not needed after all" });
        expect(h.statuses()).toEqual(["a:active", "b:skipped", "c:pending"]);
        // done walks past the skipped one.
        expect((await h.ctx.fns.session.done({ agent: h.agent, id: "a" })).next).toMatchObject({ id: "c" });
        expect(h.statuses()).toEqual(["a:done", "b:skipped", "c:active"]);
    });

    test("needs a reason, a known task, and refuses a finished one", async () => {
        const h = await setup();
        await expect(h.ctx.fns.session.skip({ agent: h.agent, id: "a", reason: "  " })).rejects.toThrow("reason");
        await expect(h.ctx.fns.session.skip({ agent: h.agent, id: "zz", reason: "x" })).rejects.toThrow("zz");
        await h.ctx.fns.session.done({ agent: h.agent, id: "a" });
        await expect(h.ctx.fns.session.skip({ agent: h.agent, id: "a", reason: "x" })).rejects.toThrow("done");
        expect(h.statuses()).toEqual(["a:done", "b:active", "c:pending"]);
    });

    test("skipping the last open task completes the plan, and a delegated child may then finish", async () => {
        const h = await setup(["a", "b"]);
        await h.ctx.fns.session.done({ agent: h.agent, id: "a" });
        const r = await h.ctx.fns.session.skip({ agent: h.agent, id: "b", reason: "out of scope" });
        expect(r).toMatchObject({ next: null, complete: true, progress: { done: 1, skipped: 1, total: 2 } });
        expect((await h.ctx.fns.agent.planBadge({ agentId: h.agent.id, onlyModel: true })).status).toBe("done");
    });

    test("the person reopens a skipped task from the list and it returns to the queue without its reason", async () => {
        const h = await setup();
        await h.ctx.fns.session.skip({ agent: h.agent, id: "a", reason: "blocked" });
        await h.ctx.fns.session.editPlanTask({ agent: h.agent, action: "reopen", id: "a" });
        const a = h.agent.scratchpad.plan.tasks.find((t: any) => t.id === "a");
        expect(a.status === "pending" || a.status === "active").toBe(true);
        expect(a.skipReason).toBeUndefined();
        // Adding a task never brings a skipped one back to life.
        await h.ctx.fns.session.skip({ agent: h.agent, id: "b", reason: "blocked too" });
        await h.ctx.fns.session.editPlanTask({ agent: h.agent, action: "add", title: "D" });
        expect(h.agent.scratchpad.plan.tasks.find((t: any) => t.id === "b").status).toBe("skipped");
    });
});

describe("session.pausePlan", () => {
    test("pauses with a visible reason, stops the task clock and writes a card, not a message", async () => {
        const h = await setup();
        const before = (await h.ctx.fns.session.getMessages({ id: h.agent.id, includeExcluded: true })).length;
        const r = await h.ctx.fns.session.pausePlan({ agent: h.agent, reason: "tests fail and I do not see why" });
        expect(r).toMatchObject({ ok: true, paused: true, task: { id: "a" }, remaining: [{ id: "a" }, { id: "b" }, { id: "c" }] });
        const plan = h.agent.scratchpad.plan;
        expect(plan.pausedAt).toBeGreaterThan(0);
        expect(plan.pauseReason).toBe("agent");
        expect(plan.pauseNote).toBe("tests fail and I do not see why");
        expect(plan.tasks[0].activeSince).toBeNull();
        expect(await h.events("plan_paused")).toMatchObject([{ by: "agent", reason: "tests fail and I do not see why", taskId: "a" }]);
        expect((await h.ctx.fns.session.getMessages({ id: h.agent.id, includeExcluded: true })).length).toBe(before);
        // A second pause changes nothing and writes no second card.
        expect(await h.ctx.fns.session.pausePlan({ agent: h.agent, reason: "again" })).toMatchObject({ paused: false, why: "already-paused" });
        expect(await h.events("plan_paused")).toHaveLength(1);
        expect(h.agent.scratchpad.plan.pauseNote).toBe("tests fail and I do not see why");
    });

    test("a pause aimed at a task that was closed meanwhile does not land on the next one", async () => {
        const h = await setup();
        await h.ctx.fns.session.done({ agent: h.agent, id: "a" });
        expect(await h.ctx.fns.session.pausePlan({ agent: h.agent, by: "limit", taskId: "a", reason: "20 reminders" })).toMatchObject({ paused: false, why: "task-changed" });
        expect(h.agent.scratchpad.plan.pausedAt).toBeNull();
        expect(await h.events("plan_paused")).toEqual([]);
    });

    test("needs a reason and an active task", async () => {
        const h = await setup(["a"]);
        await expect(h.ctx.fns.session.pausePlan({ agent: h.agent, reason: "" })).rejects.toThrow("reason");
        await h.ctx.fns.session.done({ agent: h.agent, id: "a" });
        expect(await h.ctx.fns.session.pausePlan({ agent: h.agent, reason: "stuck" })).toMatchObject({ paused: false, why: "no-active-task" });
    });

    test("Continue, done and a reopened task clear the pause and its reason", async () => {
        const h = await setup();
        const paused = async () => { await h.ctx.fns.session.pausePlan({ agent: h.agent, reason: "stuck" }); expect(h.agent.scratchpad.plan.pauseReason).toBe("agent"); };
        const clear = () => { const p = h.agent.scratchpad.plan; return [p.pausedAt ?? null, p.pauseReason ?? null, p.pauseNote ?? null]; };
        await paused();
        await h.ctx.fns.agent.continuePlan({ agent: h.agent });
        expect(clear()).toEqual([null, null, null]);
        await paused();
        await h.ctx.fns.session.done({ agent: h.agent, id: "a" });
        expect(clear()).toEqual([null, null, null]);
        await paused();
        await h.ctx.fns.session.skip({ agent: h.agent, id: "b", reason: "not needed" });
        expect(clear()).toEqual([null, null, null]);
    });

    test("the plan popup and the badge say who paused and why, and count a skipped task as closed", async () => {
        const h = await setup();
        await h.ctx.fns.session.skip({ agent: h.agent, id: "a", reason: "no access" });
        await h.ctx.fns.session.pausePlan({ agent: h.agent, reason: "need the person" });
        const popup = await h.ctx.fns.agent.planPopup({ agentId: h.agent.id, onlyModel: true });
        const skipped = popup.todo.items.find((t: any) => t.id === "a");
        expect(skipped.status).toBe("skipped");
        expect(JSON.stringify(skipped)).toContain("no access");
        expect(JSON.stringify(popup.todo)).toContain("Paused by the agent");
        const badge = await h.ctx.fns.agent.planBadge({ agentId: h.agent.id, onlyModel: true });
        expect(badge.title).toContain("1 skipped");
        expect(String(badge.text ?? badge.count ?? JSON.stringify(badge))).toContain("1/3");
    });
});
