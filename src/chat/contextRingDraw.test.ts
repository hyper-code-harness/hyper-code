// chat.contextRingDraw places a model written by hand, with no database (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

test("the ring has the model's fill, colour, words and label, escaped, and opens the compact form", async () => {
    const ctx = await mkDrawCtx();
    // A small fill in red: the colour is the model's, the draw does not work it out.
    const html: string = ctx.fns.chat.contextRingDraw({ agentId: "a1", value: 38, tone: "danger", title: 'Context "76k"', label: "<12k>" });
    for (const part of [
        'title="Context &quot;76k&quot;"', 'data-tone="danger"', 'stroke-dasharray="38.0 100"', "<span>&lt;12k&gt;</span>",
        'hx-popup="chat.compactPopup" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"',
    ]) expect(html).toContain(part);
});
