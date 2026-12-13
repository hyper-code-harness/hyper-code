// agent.planBadgeDraw places a model written by hand, with no database (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

test("with a count it is the list icon and the count, tinted in the model's colour; without one, a quiet list icon; both carry the model's words, escaped, and open the plan popup", async () => {
    const ctx = await mkDrawCtx();
    const counted: string = ctx.fns.agent.planBadgeDraw({ agentId: "a1", status: "paused", count: "1/3", tone: "info", title: 'Release · now: <b>"Test"</b>' });
    for (const part of [
        'data-meter="" data-tint="info"', "<span>1/3</span></button>", 'data-status="paused"',
        'title="Release · now: &lt;b&gt;&quot;Test&quot;&lt;/b&gt;"', 'hx-popup="agent.planPopup" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"',
    ]) expect(counted).toContain(part);
    const icon: string = ctx.fns.agent.planBadgeDraw({ agentId: "a1", status: "none", title: "No plan" });
    for (const part of ['class="w-icon-button"', "ph-list-checks", 'title="No plan"', 'data-status="none"', 'hx-popup="agent.planPopup"']) expect(icon).toContain(part);
});
