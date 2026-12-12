import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import press from "./$hook_screen.press";

// cfux (2026-12): an automatic retry scheduled days ahead must not hold the person's move in a tour.
test("a tour press wakes the guide now even when an automatic retry is scheduled days later", async () => {
    const ctx: any = await mkTestCtx();
    const guide = await ctx.fns.agent.start({ model: "mock:test" });
    ctx.state.registry.ui.state = async () => ({ agentId: guide.id });
    await ctx.fns.procs.db.run({ sql: "UPDATE agents SET next_run_at = ? WHERE id = ?", params: [Date.now() + 5 * 86_400_000, guide.id] });
    await press(ctx, null, { pressed: "next", say: "Это Анна", url: "/ehr", at: new Date().toISOString() });
    expect(String((await ctx.fns.session.getMessages({ id: guide.id })).at(-1)?.content)).toContain('[tour] The user pressed next on step "Это Анна"');
    expect((await ctx.fns.agent.claimPendingTurn({ now: Date.now() }))?.id).toBe(guide.id);
});
