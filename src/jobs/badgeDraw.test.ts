// jobs.badgeDraw draws the background-jobs badge of the message box from a literal number, with no database (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

test("the badge counts the running jobs and opens the jobs popup; with nothing running it is not drawn", async () => {
    const ctx = await mkDrawCtx();
    const one: string = ctx.fns.jobs.badgeDraw({ agentId: "a1", running: 1 });
    expect(one).toContain("ph-hourglass-medium");
    expect(one).toContain('title="1 job running in the background — click to see or stop"');
    expect(one).toContain('<span class="w-badge-mark">1</span>');
    expect(one).toContain('data-action="jobs" data-entity="agent" data-id="a1"');
    expect(one).toContain('hx-popup="jobs.popup" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"');
    const two: string = ctx.fns.jobs.badgeDraw({ agentId: "a1", running: 2 });
    expect(two).toContain('title="2 jobs running in the background — click to see or stop"');
    expect(ctx.fns.jobs.badgeDraw({ agentId: "a1", running: 0 })).toBe("");
});
