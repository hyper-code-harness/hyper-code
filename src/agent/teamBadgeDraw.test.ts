// agent.teamBadgeDraw draws the subagents badge of the message box from a literal number, with no database (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

test("the badge counts the working subagents and opens the team popup; with nobody working it is not drawn", async () => {
    const ctx = await mkDrawCtx();
    const one: string = ctx.fns.agent.teamBadgeDraw({ agentId: "a1", working: 1 });
    expect(one).toContain("ph-robot");
    expect(one).toContain('title="1 subagent working — click to see or stop"');
    expect(one).toContain('<span class="w-badge-mark">1</span>');
    expect(one).toContain('data-action="team" data-entity="agent" data-id="a1"');
    expect(one).toContain('hx-popup="agent.teamPopup" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"');
    const three: string = ctx.fns.agent.teamBadgeDraw({ agentId: "a1", working: 3 });
    expect(three).toContain('title="3 subagents working — click to see or stop"');
    expect(three).toContain('<span class="w-badge-mark">3</span>');
    expect(ctx.fns.agent.teamBadgeDraw({ agentId: "a1", working: 0 })).toBe("");
});
