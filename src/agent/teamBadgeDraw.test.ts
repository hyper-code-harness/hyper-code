// agent.teamBadgeDraw places the model of the subagents badge, written by hand, with no database (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

test("a robot icon with the model's count and words that opens the team popup of the chat", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.agent.teamBadgeDraw({ agentId: "a1", count: 3, label: "3 subagents working — click to see or stop" });
    expect(html).toContain("ph-robot");
    expect(html).toContain('title="3 subagents working — click to see or stop"');
    expect(html).toContain('<span class="w-badge-mark">3</span>');
    expect(html).toContain('data-action="team" data-entity="agent" data-id="a1"');
    expect(html).toContain('hx-popup="agent.teamPopup" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"');
});
