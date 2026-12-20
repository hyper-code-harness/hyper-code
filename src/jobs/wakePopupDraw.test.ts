import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

test("wakePopupDraw: Add submit button uses md control size to match select and input height", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.jobs.wakePopupDraw({
        agentId: "a1",
        title: "Wake-ups",
        timezone: "Europe/Paris",
        rows: [],
        draft: { prompt: "", repeat: "in", amount: "30", unit: "min", at: "2026-12-20T14:00", interval: "1h", time: "09:00" },
    });

    expect(html).toContain('class="w-wake-fields"');
    expect(html).toContain('<select class="w-select" data-width="auto" data-field="repeat" name="repeat"');
    expect(html).toContain('<input class="w-input" data-width="short" data-field="amount" name="amount"');
    expect(html).toContain('<select class="w-select" data-width="auto" data-field="unit" name="unit"');
    expect(html).toMatch(/<button type="submit" class="w-btn" data-tone="primary" data-size="md"[^>]*data-action="add-wake"/);
    expect(html).not.toMatch(/data-size="sm"[^>]*data-action="add-wake"/);
});

test("w stylesheet: a select is drawn like the composer chips — no system control, no frame, thin chevron, hover fill", async () => {
    const css = await Bun.file(new URL("../w/$style_w.css", import.meta.url)).text();
    expect(css).toMatch(/\.w-select\s*\{[^}]*appearance:\s*none[^}]*border-color:\s*transparent[^}]*background-color:\s*transparent/);
    expect(css).toMatch(/\.w-select\s*\{[^}]*--w-chev:\s*var\(--w-ink-faint\)[^}]*linear-gradient\(45deg/);
    expect(css).toMatch(/\.w-select:hover\s*\{[^}]*background-color:\s*var\(--w-hover\)[^}]*--w-chev:\s*var\(--w-ink\)/);
    expect(css).toMatch(/\.w-wake-fields\s*>\s*\.w-btn\s*\{[^}]*margin-left:\s*auto[^}]*flex:\s*none/);
    expect(css).toMatch(/\.w-wake-fields \.w-select\[data-width="auto"\]\s*\{[^}]*flex:\s*none/);
});
