// agent.teamBadgeDraw places a model written by hand, with no database (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

test("a robot icon with the model's count and words, escaped, that opens the team popup", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.agent.teamBadgeDraw({ agentId: "a1", count: 3, label: "3 <working>" });
    for (const part of [
        "ph-robot", 'title="3 &lt;working&gt;"', '<span class="w-badge-mark">3</span>',
        'hx-popup="agent.teamPopup" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"',
    ]) expect(html).toContain(part);
});
