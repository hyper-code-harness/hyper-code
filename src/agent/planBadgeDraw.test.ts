// agent.planBadgeDraw places the model of the plan element, written by hand, with no database (docs/draw-functions.md).
// The words and the states themselves are said by agent.planBadge and checked in planBadge.test.ts.
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

test("with a count it is the list icon and the count, the icon in the model's colour, with its tooltip, that opens the plan popup", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.agent.planBadgeDraw({ agentId: "a1", status: "working", count: "1/3", tone: "info", title: "Release · 1 of 3 tasks done · now: Test it — click to open" });
    expect(html).toMatch(/^<button class="w-btn" data-tone="ghost"/);
    expect(html).toContain('data-meter="" data-tint="info"');
    expect(html).toContain("ph-list-checks");
    expect(html).toContain("<span>1/3</span></button>");
    expect(html).toContain('title="Release · 1 of 3 tasks done · now: Test it — click to open"');
    expect(html).toContain('data-action="plan" data-entity="agent" data-id="a1" data-status="working"');
    expect(html).toContain('hx-popup="agent.planPopup" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"');
    // The colour and the state are the model's: the draw does not work them out from the count.
    const odd: string = ctx.fns.agent.planBadgeDraw({ agentId: "a1", status: "paused", count: "3/3", tone: "neutral", title: "t" });
    expect(odd).not.toContain("data-tint");
    expect(odd).toContain('data-status="paused"');
});

test("without a count it is a quiet list icon with the model's words; everything given is escaped", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.agent.planBadgeDraw({ agentId: "a1", status: "none", title: "No plan — click to add tasks" });
    expect(html).toContain('class="w-icon-button"');
    expect(html).toContain("ph-list-checks");
    expect(html).toContain('title="No plan — click to add tasks"');
    expect(html).toContain('data-status="none"');
    expect(html).toContain('hx-popup="agent.planPopup"');
    const odd: string = ctx.fns.agent.planBadgeDraw({ agentId: "a1", status: "working", count: "0/1", tone: "info", title: '<b>R</b> · now: say "hi"' });
    expect(odd).not.toContain("<b>");
    expect(odd).toContain("&lt;b&gt;R&lt;/b&gt; · now: say &quot;hi&quot;");
});
