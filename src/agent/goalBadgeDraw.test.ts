// agent.goalBadgeDraw places a model written by hand, with no database (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

test("the target icon carries the model's words, state and colour, escaped, and opens the goal editor; without a tone it is grey", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.agent.goalBadgeDraw({ agentId: "a1", status: "active", tone: "info", label: "Goal active: <i>Ship</i>" });
    for (const part of [
        "ph-target", 'title="Goal active: &lt;i&gt;Ship&lt;/i&gt;"', 'data-status="active"', 'data-tone="info"',
        'hx-popup="agent.goalPopup" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"',
    ]) expect(html).toContain(part);
    expect(ctx.fns.agent.goalBadgeDraw({ agentId: "a1", status: "paused", label: "Goal paused" })).not.toContain("data-tone");
});
