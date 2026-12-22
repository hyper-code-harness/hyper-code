import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

async function parentWithWork(ctx: any) {
    const parent = await ctx.fns.agent.start({ model: "mock:test", title: "host" });
    await ctx.fns.session.plan({ agent: parent, title: "Ship it", tasks: [{ id: "a", title: "First" }, { id: "b", title: "Second" }] });
    const live = await ctx.fns.session.load({ id: parent.id });
    live.scratchpad = {
        ...live.scratchpad,
        goal: { text: "be done" }, parked: { reason: "usage_limit" }, delegation: { parentId: "x", status: "working" },
        sleepFor: "y", side: { hostId: "z" }, knowledgeSidecarFor: "k", goalSidecarFor: "g", activeStatusLine: "line",
        compaction: { summary: "earlier" }, worldState: { cwd: "/w" }, workspaceInstructions: { hash: "h" }, notes: ["keep"],
    };
    await ctx.fns.session.updateScratchpad({ id: parent.id, scratchpad: live.scratchpad });
    parent.scratchpad = live.scratchpad;   // the cached live agent, which session.fork reads first
    return parent;
}

test("a fork gets the parent's knowledge but none of its work in progress", async () => {
    const ctx: any = await mkTestCtx();
    const parent = await parentWithWork(ctx);
    const child = await ctx.fns.session.fork({ id: parent.id });
    const stored = (await ctx.fns.session.load({ id: child.id }))!;
    for (const key of ["plan", "goal", "parked", "delegation", "sleepFor", "side", "knowledgeSidecarFor", "goalSidecarFor", "activeStatusLine"])
        expect(stored.scratchpad[key]).toBeUndefined();
    expect(stored.scratchpad).toMatchObject({ compaction: { summary: "earlier" }, worldState: { cwd: "/w" }, workspaceInstructions: { hash: "h" }, notes: ["keep"] });
    // The parent keeps its own work.
    expect((await ctx.fns.session.load({ id: parent.id }))!.scratchpad.plan.title).toBe("Ship it");
    // With nothing active, an idle fork has nothing to be reminded of.
    expect((await ctx.fns.agent.planOnStop({ agent: stored })).action).toBe("none");
});

test("withPlan copies the plan paused: shown, editable, never run by itself", async () => {
    const ctx: any = await mkTestCtx();
    const parent = await parentWithWork(ctx);
    const child = await ctx.fns.session.fork({ id: parent.id, withPlan: true });
    const plan = (await ctx.fns.session.load({ id: child.id }))!.scratchpad.plan;
    expect(plan.title).toBe("Ship it");
    expect(plan.tasks.map((t: any) => t.status)).toEqual(["active", "pending"]);
    expect(plan.pausedAt).toBeGreaterThan(0);
    expect(plan.pauseReason).toBe("fork");
    expect(plan.tasks[0].activeSince).toBeNull();
    const stop = await ctx.fns.agent.planOnStop({ agent: await ctx.fns.session.load({ id: child.id }) });
    expect(stop).toMatchObject({ action: "none", why: "paused" });
    // The parent's plan is not paused by the fork.
    expect((await ctx.fns.session.load({ id: parent.id }))!.scratchpad.plan.pausedAt).toBeFalsy();
});
