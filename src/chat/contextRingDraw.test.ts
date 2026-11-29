// chat.contextRingDraw draws the context ring from literal numbers, with no database (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

const title = (html: string) => /title="([^"]*)"/.exec(html)?.[1];
const tone = (html: string) => /class="w-ring" data-tone="(\w+)"/.exec(html)?.[1];
const filled = (html: string) => Number(/stroke-dasharray="([\d.]+) 100"/.exec(html)?.[1]);

test("the ring shows the share of the window, says the numbers in the tooltip and opens the compact form", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.chat.contextRingDraw({ agentId: "a1", used: 76_000, window: 200_000 });
    expect(title(html)).toBe("Context 76k of 200k · 38% — click to compact");
    expect(filled(html)).toBe(38);
    expect(tone(html)).toBe("neutral");
    expect(html).toContain('hx-popup="chat.compactPopup" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"');
});

test("the ring changes tone as the window fills and never overflows it", async () => {
    const ctx = await mkDrawCtx();
    const ring = (used: number) => ctx.fns.chat.contextRingDraw({ agentId: "a1", used, window: 100_000 }) as string;
    expect([tone(ring(69_000)), tone(ring(80_000)), tone(ring(95_000))]).toEqual(["neutral", "warning", "danger"]);
    expect(filled(ring(250_000))).toBe(100);
    expect(title(ring(250_000))).toBe("Context 250k of 100k · 100% — click to compact");
    expect(title(ring(900))).toBe("Context 900 of 100k · 1% — click to compact");
});

test("without a known window the ring shows the token count alone; with nothing used it is not drawn", async () => {
    const ctx = await mkDrawCtx();
    for (const window of [undefined, null, 0]) {
        const html: string = ctx.fns.chat.contextRingDraw({ agentId: "a1", used: 12_400, window });
        expect(title(html)).toBe("Context 12k tokens — click to compact");
        expect(html).toContain("<span>12k</span>");
        expect(filled(html)).toBe(0);
    }
    expect(ctx.fns.chat.contextRingDraw({ agentId: "a1", used: 0, window: 200_000 })).toBe("");
});
