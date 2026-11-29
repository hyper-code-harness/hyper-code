// jobs.badgeDraw places the model of the background-jobs badge, written by hand, with no database (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

test("an hourglass icon with the model's count and words that opens the jobs popup of the chat", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.jobs.badgeDraw({ agentId: "a1", count: 2, label: "2 jobs running in the background — click to see or stop" });
    expect(html).toContain("ph-hourglass-medium");
    expect(html).toContain('title="2 jobs running in the background — click to see or stop"');
    expect(html).toContain('<span class="w-badge-mark">2</span>');
    expect(html).toContain('data-action="jobs" data-entity="agent" data-id="a1"');
    expect(html).toContain('hx-popup="jobs.popup" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"');
});
