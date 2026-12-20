import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import delegate from "./delegate";
import team from "./team";
import steer from "./steer";
import ask from "./ask";
import done from "../session/done";
import renderMeta from "../ui/agentMetaPanel";
import archiveMember from "./archiveMember";
import unarchiveMember from "./unarchiveMember";
import archiveCompleted from "./archiveCompleted";
import stopMember from "./stopMember";
import retryMember from "./retryMember";

async function setup() {
    const ctx = await mkTestCtx();
    ctx.fns.agent.delegate = delegate;
    ctx.fns.agent.team = team;
    ctx.fns.agent.steer = steer;
    ctx.fns.agent.ask = ask;
    ctx.fns.session.done = done;
    ctx.fns.agent.wakeWorker = () => {};
    return ctx;
}

describe("team delegation", () => {
    test("delegate forks a child and assigns the native session plan", async () => {
        const ctx = await setup();
        const parent = await ctx.fns.agent.start({ model: "m", title: "Parent" });
        ctx.fns.agent.run = async () => { throw new Error("durable delegate must not run inline"); };
        const member = await delegate(ctx, null, {
            agent: parent,
            title: "Research",
            tasks: [
                { id: "inspect", title: "Inspect sources" },
                { id: "report", title: "Report findings" },
            ],
        });
        const child = ctx.state.agent[member.id];
        expect(child.parentId).toBe(parent.id);
        expect(child.forkOffset).toBe(0);
        expect(child.scratchpad.plan.tasks.map((task: any) => task.status)).toEqual(["active", "pending"]);
        const members = await team(ctx, null, { agent: parent });
        expect(members[0]).toMatchObject({ id: child.id, status: "working" });
        expect(members[0]!.plan.tasks).toHaveLength(2);
    });

    test("delegate inherits the parent model and requested effort durably", async () => {
        const ctx = await setup();
        const parent = await ctx.fns.agent.start({ model: "mock:parent" });
        parent.reasoningEffort = "xhigh";
        await ctx.fns.session.save({ agent: parent });
        const member = await delegate(ctx, null, { agent: parent, title: "Review", tasks: [{ id: "review", title: "Review" }] });
        expect(ctx.state.agent[member.id]).toMatchObject({ model: "mock:parent", reasoningEffort: "xhigh" });
        const loaded = await ctx.fns.session.load({ id: member.id });
        expect(loaded).toMatchObject({ model: "mock:parent", reasoningEffort: "xhigh" });
    });

    test("delegate overrides child model and effort without changing its parent", async () => {
        const ctx = await setup();
        const parent = await ctx.fns.agent.start({ model: "mock:parent" });
        parent.reasoningEffort = "high";
        await ctx.fns.session.save({ agent: parent });
        const member = await delegate(ctx, null, { agent: parent, title: "Panel", tasks: [{ id: "review", title: "Review" }], model: "mock:reviewer", reasoningEffort: "off" });
        expect(await ctx.fns.session.load({ id: member.id })).toMatchObject({ model: "mock:reviewer", reasoningEffort: "off", forkOffset: 0 });
        expect(await ctx.fns.session.load({ id: parent.id })).toMatchObject({ model: "mock:parent", reasoningEffort: "high" });
    });

    test("delegate independently defaults omitted settings and preserves explicit auto", async () => {
        const ctx = await setup();
        const parent = await ctx.fns.agent.start({ model: "mock:parent" });
        parent.reasoningEffort = "low";
        for (const [overrides, expected] of [
            [{ model: "mock:reviewer" }, { model: "mock:reviewer", reasoningEffort: "low" }],
            [{ reasoningEffort: "auto" as const }, { model: "mock:parent", reasoningEffort: "auto" }],
        ] as const) {
            const member = await delegate(ctx, null, { agent: parent, title: "Review", tasks: [{ id: "review", title: "Review" }], ...overrides });
            expect(await ctx.fns.session.load({ id: member.id })).toMatchObject(expected);
        }
        delete parent.reasoningEffort;
        const member = await delegate(ctx, null, { agent: parent, title: "Old parent", tasks: [{ id: "review", title: "Review" }] });
        expect((await ctx.fns.session.load({ id: member.id })).reasoningEffort).toBe("auto");
    });

    test("invalid endpoint or effort fails before creating or queuing any child", async () => {
        const ctx = await setup();
        const parent = await ctx.fns.agent.start({ model: "mock:parent" });
        const before = await ctx.fns.procs.db.select({ sql: "SELECT id FROM agents ORDER BY id" });
        let wakeCount = 0;
        ctx.fns.agent.wakeWorker = () => { wakeCount++; };
        for (const [settings, error] of [
            [{ model: "missing-delegation-provider:test" }, "cannot resolve model"],
            [{ model: "hyper/missing-node:test" }, "hyper node not configured"],
            [{ model: " " }, "model must be a non-empty"],
            [{ reasoningEffort: "huge" }, "invalid reasoningEffort"],
        ] as const) {
            await expect(delegate(ctx, null, { agent: parent, title: "Bad", tasks: [{ id: "bad", title: "Bad" }], ...settings } as any)).rejects.toThrow(error);
            expect(await ctx.fns.procs.db.select({ sql: "SELECT id FROM agents ORDER BY id" })).toEqual(before);
        }
        expect(wakeCount).toBe(0);
    });

    test("completing a child task steers one durable update and schedules idle parent", async () => {
        const ctx = await setup();
        const parent = await ctx.fns.agent.start({ model: "m" });
        const child = await ctx.fns.session.fork({ id: parent.id, title: "Child" });
        child.scratchpad.delegation = { parentId: parent.id, status: "working" };
        await ctx.fns.session.updateScratchpad({ id: child.id, scratchpad: child.scratchpad });
        await ctx.fns.session.plan({ agent: child, title: "Work", tasks: [
            { id: "one", title: "First" }, { id: "two", title: "Second" },
        ] });
        await done(ctx, null, { agent: child, id: "one" });
        await done(ctx, null, { agent: child, id: "one" });
        const messages = await ctx.fns.session.getMessages({ id: parent.id, includeExcluded: true });
        expect(messages.filter((m: any) => m.message_type === "team_update")).toHaveLength(1);
        expect(messages.find((m: any) => m.message_type === "team_update")?.excluded_from_cursor).toBeUndefined();
        const row = (await ctx.fns.procs.db.select({ sql: "SELECT next_run_at FROM agents WHERE id = ?", params: [parent.id] }) as any[])[0];
        expect(Number(row.next_run_at)).toBeGreaterThan(0);
    });

    test("ask rejects agents outside the direct team", async () => {
        const ctx = await setup();
        const parent = await ctx.fns.agent.start({ model: "m" });
        const stranger = await ctx.fns.agent.start({ model: "m" });
        await expect(ask(ctx, null, { agent: parent, member: stranger.id, question: "details?" })).rejects.toThrow("not a direct child");
    });

    test("finishTask requires result and stores it on the final completed task", async () => {
        const ctx = await setup();
        const parent = await ctx.fns.agent.start({ model: "m" });
        const child = await ctx.fns.session.fork({ id: parent.id, title: "Child", offset: 0 });
        child.scratchpad = { delegation: { parentId: parent.id, status: "working" } };
        await ctx.fns.session.updateScratchpad({ id: child.id, scratchpad: child.scratchpad });
        await ctx.fns.session.plan({ agent: child, title: "Work", tasks: [{ id: "final", title: "Final" }] });
        await done(ctx, null, { agent: child, id: "final" });
        const finishTask = (await import("./finishTask")).default;
        await expect(finishTask(ctx, null, { agent: child, summary: "done" } as any)).rejects.toThrow("result is required");
        await finishTask(ctx, null, { agent: child, summary: "done", result: { findings: ["x"] } });
        expect(child.scratchpad.plan.tasks[0].result).toEqual({ findings: ["x"] });
        expect(child.scratchpad.plan.tasks[0].resultSummary).toBe("done");
    });

    test("a delegated child may skip tasks: the result lands on the last task really done, and a stuck child reports blocked", async () => {
        const ctx = await setup();
        const parent = await ctx.fns.agent.start({ model: "m" });
        const child = await ctx.fns.session.fork({ id: parent.id, title: "Child", offset: 0 });
        child.scratchpad = { delegation: { parentId: parent.id, status: "working" } };
        await ctx.fns.session.updateScratchpad({ id: child.id, scratchpad: child.scratchpad });
        await ctx.fns.session.plan({ agent: child, title: "Work", tasks: [{ id: "look", title: "Look" }, { id: "extra", title: "Extra" }] });
        const finishTask = (await import("./finishTask")).default;
        // Stuck: the child pauses its plan, and the parent sees a blocked member instead of waiting for ever.
        await ctx.fns.session.pausePlan({ agent: child, reason: "no access to the repository" });
        const stored = async () => { const row = (await ctx.fns.procs.db.select({ sql: "SELECT scratchpad FROM agents WHERE id = ?", params: [child.id] }) as any[])[0]; return typeof row.scratchpad === "string" ? JSON.parse(row.scratchpad) : row.scratchpad; };
        expect((await stored()).delegation).toMatchObject({ status: "blocked" });
        expect(String((await stored()).delegation.summary ?? "")).toContain("no access to the repository");
        const steered = (await ctx.fns.session.getMessages({ id: parent.id, includeExcluded: true })).map((m: any) => String(m.content));
        expect(steered.some((text: string) => text.includes("no access to the repository"))).toBe(true);
        // Unblocked: one task done, the other skipped — the plan is closed and the child may finish.
        await ctx.fns.agent.continuePlan({ agent: child });
        await done(ctx, null, { agent: child, id: "look" });
        await expect(finishTask(ctx, null, { agent: child, summary: "early", result: { n: 0 } })).rejects.toThrow("fully completed");
        await ctx.fns.session.skip({ agent: child, id: "extra", reason: "the first step answered it" });
        await finishTask(ctx, null, { agent: child, summary: "done", result: { n: 1 } });
        expect(child.scratchpad.plan.tasks.map((t: any) => [t.id, t.status, t.resultSummary ?? null])).toEqual([["look", "done", "done"], ["extra", "skipped", null]]);
        expect((await stored()).delegation).toMatchObject({ status: "ready" });
    });

    test("steer schedules a parent even when it is already running", async () => {
        const ctx = await setup();
        const parent = await ctx.fns.agent.start({ model: "m" });
        const child = await ctx.fns.session.fork({ id: parent.id, offset: 0 });
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'running', next_run_at = NULL WHERE id = ?", params: [parent.id] });
        await steer(ctx, null, { from: child, event: "task.completed", summary: "ready" });
        const row = (await ctx.fns.procs.db.select({ sql: "SELECT next_run_at FROM agents WHERE id = ?", params: [parent.id] }) as any[])[0];
        expect(Number(row.next_run_at)).toBeGreaterThan(0);
    });


    test("finishTask is one-shot and does not duplicate final steering", async () => {
        const ctx = await setup();
        const parent = await ctx.fns.agent.start({ model: "m" });
        const child = await ctx.fns.session.fork({ id: parent.id, offset: 0 });
        child.scratchpad = { delegation: { parentId: parent.id, status: "working" } };
        await ctx.fns.session.updateScratchpad({ id: child.id, scratchpad: child.scratchpad });
        await ctx.fns.session.plan({ agent: child, title: "Work", tasks: [{ id: "final", title: "Final" }] });
        await done(ctx, null, { agent: child, id: "final" });
        const finishTask = (await import("./finishTask")).default;
        await finishTask(ctx, null, { agent: child, summary: "first", result: { value: 1 } });
        await finishTask(ctx, null, { agent: child, summary: "second", result: { value: 2 } });
        expect(child.scratchpad.plan.tasks[0].result).toEqual({ value: 1 });
        const updates = (await ctx.fns.session.getMessages({ id: parent.id, includeExcluded: true }))
            .filter((m: any) => m.message_type === "team_update" && String(m.content).includes('event="plan.completed"'));
        expect(updates).toHaveLength(1);
    });


    test("stops and durably retries a delegated member", async () => {
        const ctx = await setup();
        ctx.fns.agent.stopMember = stopMember;
        ctx.fns.agent.retryMember = retryMember;
        const parent = await ctx.fns.agent.start({ model: "m" });
        const child = await ctx.fns.session.fork({ id: parent.id, offset: 0 });
        child.scratchpad = { delegation: { parentId: parent.id, status: "working" } };
        await ctx.fns.session.updateScratchpad({ id: child.id, scratchpad: child.scratchpad });
        await ctx.fns.session.plan({ agent: child, title: "Work", tasks: [{ id: "one", title: "One" }] });
        await stopMember(ctx, null, { agent: parent, member: child.id });
        expect(child.scratchpad.delegation.status).toBe("blocked");
        expect(child.scratchpad.plan.pausedAt).not.toBeNull();
        await retryMember(ctx, null, { agent: parent, member: child.id });
        const reloaded = await ctx.fns.session.load({ id: child.id });
        expect(reloaded!.scratchpad.delegation.status).toBe("working");
        expect(reloaded!.scratchpad.plan.pausedAt).toBeNull();
        const row = (await ctx.fns.procs.db.select({ sql: "SELECT next_run_at FROM agents WHERE id = ?", params: [child.id] }) as any[])[0];
        expect(Number(row.next_run_at)).toBeGreaterThan(0);
    });


    test("refuses to archive a working or running member", async () => {
        const ctx = await setup();
        const parent = await ctx.fns.agent.start({ model: "m" });
        const child = await ctx.fns.session.fork({ id: parent.id, offset: 0 });
        child.scratchpad = { delegation: { parentId: parent.id, status: "working" } };
        await ctx.fns.session.updateScratchpad({ id: child.id, scratchpad: child.scratchpad });
        await expect(archiveMember(ctx, null, { agent: parent, member: child.id })).rejects.toThrow("cannot archive a working member");
        child.scratchpad.delegation.status = "ready";
        await ctx.fns.session.updateScratchpad({ id: child.id, scratchpad: child.scratchpad });
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'running' WHERE id = ?", params: [child.id] });
        await expect(archiveMember(ctx, null, { agent: parent, member: child.id })).rejects.toThrow("cannot archive a working member");
    });


    test("archives, filters, restores, and timeout-cleans ready members", async () => {
        const ctx = await setup();
        const parent = await ctx.fns.agent.start({ model: "m" });
        const child = await ctx.fns.session.fork({ id: parent.id, offset: 0, visibility: "team" });
        child.scratchpad = { delegation: { parentId: parent.id, status: "ready", summary: "done" } };
        await ctx.fns.session.updateScratchpad({ id: child.id, scratchpad: child.scratchpad });
        expect((await team(ctx, null, { agent: parent })).map((m: any) => m.id)).toContain(child.id);
        await archiveMember(ctx, null, { agent: parent, member: child.id });
        expect(await team(ctx, null, { agent: parent })).toHaveLength(0);
        expect((await team(ctx, null, { agent: parent, includeArchived: true }))[0]!.archivedAt).not.toBeNull();
        await unarchiveMember(ctx, null, { agent: parent, member: child.id });
        expect(await team(ctx, null, { agent: parent })).toHaveLength(1);
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET updated_at = 1 WHERE id = ?", params: [child.id] });
        expect((await archiveCompleted(ctx, null, { olderThanMs: 0 })).archived).toContain(child.id);
    });


    test("parent Meta panel renders child plans in Team", async () => {
        // the real UI helpers (button, toggle, sections…), not hand stubs that fall behind them
        const ctx: any = await mkTestCtx({ db: false });
        const html = await renderMeta(ctx, null, {
            agent: { id: "p", scratchpad: {}, goal: null } as any,
            archivedTeam: [{ id: "z", title: "Old research", runState: "idle", status: "ready", summary: "Archived result", updatedAt: 1, archivedAt: 2, plan: { tasks: [] } }],
            team: [{ id: "c", title: "Research", runState: "running", status: "working", summary: null, updatedAt: 1, plan: { tasks: [
                { id: "a", title: "Inspect", status: "done" },
                { id: "b", title: "Compare", status: "active" },
            ] } }],
        });
        expect(html).toContain("Team");
        expect(html).toContain("Research");
        expect(html).toContain("Inspect");
        expect(html).toContain("Compare");
        expect(html).toContain('/agent/c');
        expect(html).toContain("Show archived (1)");
        expect(html).toContain("Old research");
        expect(html).toContain("/unarchive");
        expect(html).toContain("Restore &amp; open");
        expect(html).toContain("/stop");
    });
});
