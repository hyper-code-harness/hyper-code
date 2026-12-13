// jobs.badgeDraw places a model written by hand, with no database (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

test("an hourglass icon with the model's count and words, escaped, that opens the jobs popup", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.jobs.badgeDraw({ agentId: "a1", count: 2, label: "2 <running>" });
    for (const part of [
        "ph-hourglass-medium", 'title="2 &lt;running&gt;"', '<span class="w-badge-mark">2</span>',
        'hx-popup="jobs.popup" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"',
    ]) expect(html).toContain(part);
});
