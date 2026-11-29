// chat.contextRingDraw places the model of the context ring, written by hand, with no database (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

const title = (html: string) => /class="w-ring-button" title="([^"]*)" aria-label="([^"]*)"/.exec(html)?.slice(1, 3);
const tone = (html: string) => /class="w-ring" data-tone="(\w+)"/.exec(html)?.[1];
const filled = (html: string) => Number(/stroke-dasharray="([\d.]+) 100"/.exec(html)?.[1]);

test("the ring is filled, coloured and named as its model says, and opens the compact form of the agent", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.chat.contextRingDraw({ agentId: "a1", value: 38, tone: "neutral", title: "Context 76k of 200k · 38% — click to compact" });
    expect(title(html)).toEqual(["Context 76k of 200k · 38% — click to compact", "Context 76k of 200k · 38% — click to compact"]);
    expect(filled(html)).toBe(38);
    expect(tone(html)).toBe("neutral");
    expect(html).toContain('hx-popup="chat.compactPopup" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"');
    expect(html).not.toContain("<span>");
});

test("the colour is the model's, not worked out from the fill; a label is put beside the ring", async () => {
    const ctx = await mkDrawCtx();
    // A full ring drawn neutral: the draw does not decide the colour.
    expect(tone(ctx.fns.chat.contextRingDraw({ agentId: "a1", value: 100, tone: "neutral", title: "t" }))).toBe("neutral");
    expect(tone(ctx.fns.chat.contextRingDraw({ agentId: "a1", value: 5, tone: "danger", title: "t" }))).toBe("danger");
    const counted: string = ctx.fns.chat.contextRingDraw({ agentId: "a1", value: 0, tone: "neutral", label: "12k", title: "Context 12k tokens — click to compact" });
    expect(counted).toContain("<span>12k</span>");
    expect(filled(counted)).toBe(0);
    expect(ctx.fns.chat.contextRingDraw({ agentId: "a1", value: 0, tone: "neutral", label: "<1k>", title: 'a "b"' })).toContain("&lt;1k&gt;");
});
