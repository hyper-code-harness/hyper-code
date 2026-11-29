// agent.goalBadgeDraw places the model of the goal button, written by hand, with no database (docs/draw-functions.md).
// The words and the states themselves are said by agent.goalBadge and checked in goalBadge.test.ts.
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

test("the target icon carries the model's words and state and opens the goal editor; only a toned model is coloured", async () => {
    const ctx = await mkDrawCtx();
    const active: string = ctx.fns.agent.goalBadgeDraw({ agentId: "a1", status: "active", tone: "info", label: "Goal active: Ship v2 — click to edit" });
    expect(active).toContain("ph-target");
    expect(active).toContain('title="Goal active: Ship v2 — click to edit"');
    expect(active).toContain('data-action="goal" data-entity="agent" data-id="a1" data-status="active" data-tone="info"');
    expect(active).toContain('hx-popup="agent.goalPopup" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"');
    // Never a pressed background: the colour alone says "active".
    expect(active).not.toContain("aria-pressed");
    const grey: string = ctx.fns.agent.goalBadgeDraw({ agentId: "a1", status: "needs-user", label: "Goal needs user: Ship v2 — click to edit" });
    expect(grey).not.toContain("data-tone");
    expect(grey).toContain('data-status="needs-user"');
    expect(ctx.fns.agent.goalBadgeDraw({ agentId: "a1", status: "paused", label: "Goal paused: <i>done</i>" })).toContain("Goal paused: &lt;i&gt;done&lt;/i&gt;");
});
