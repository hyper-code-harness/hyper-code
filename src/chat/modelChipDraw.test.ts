// chat.modelChipDraw places a model written by hand, with no database (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

test("the two chips carry the model's words, escaped, and open their pickers; without an effort only the model chip is drawn", async () => {
    const ctx = await mkDrawCtx();
    const model = { name: "Opus <4.5>", route: "anthropic:claude-opus-4-5", title: 'Model "title"', label: "Model label" };
    const html: string = ctx.fns.chat.modelChipDraw({ agentId: "a1", model, effort: { name: "High & dry", title: "Effort title", label: "Effort label" } });
    for (const part of [
        'title="Model &quot;title&quot;"', 'aria-label="Model label"', ">Opus &lt;4.5&gt;<", 'hx-popup="agent.modelPicker"',
        'aria-label="Model: anthropic:claude-opus-4-5"',   // the route picks the logo
        'title="Effort title"', 'aria-label="Effort label"', ">High &amp; dry<", 'hx-popup="agent.effortPicker"',
        'hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"',
    ]) expect(html).toContain(part);
    expect(ctx.fns.chat.modelChipDraw({ agentId: "a1", model })).not.toContain("agent.effortPicker");
});
