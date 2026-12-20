import { expect, test } from "bun:test";
import wakePopupDraw from "./wakePopupDraw";
import wActionAttrs from "../w/actionAttrs";
import wButton from "../w/button";
import wEscape from "../w/escape";
import wHooks from "../w/hooks";
import wIcon from "../w/icon";
import wInput from "../w/input";
import wKbd from "../w/kbd";
import wMarks from "../w/marks";
import wSelect from "../w/select";
import wTextarea from "../w/textarea";
import popupContent from "../ui/popupContent";

function mkPureCtx(): any {
    const ctx: any = { state: {}, env: {}, session: null, fns: {} };
    const bind = (fn: any) => (opts: any) => fn(ctx, null, opts);
    ctx.fns.w = {
        actionAttrs: bind(wActionAttrs),
        button: bind(wButton),
        escape: bind(wEscape),
        hooks: bind(wHooks),
        icon: bind(wIcon),
        input: bind(wInput),
        kbd: bind(wKbd),
        marks: bind(wMarks),
        select: bind(wSelect),
        textarea: bind(wTextarea),
    };
    ctx.fns.ui = { popupContent: bind(popupContent) };
    return ctx;
}

test("wakePopupDraw: Add submit button uses md control size to match select and input height", () => {
    const html = wakePopupDraw(mkPureCtx(), null, {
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

test("w stylesheet: select and input share control alignment, custom select padding, and non-shrinking auto width", async () => {
    const css = await Bun.file(new URL("../w/$style_w.css", import.meta.url)).text();
    expect(css).toMatch(/\.w-input,\s*\.w-select\s*\{[^}]*height:\s*var\(--w-control\)[^}]*line-height:\s*var\(--w-line-ui\)[^}]*margin:\s*0/);
    expect(css).toMatch(/\.w-select\s*\{[^}]*appearance:\s*none[^}]*padding-right:\s*var\(--w-s6\)/);
    expect(css).toMatch(/\.w-select\[data-width="auto"\]\s*\{[^}]*flex:\s*none/);
    expect(css).toMatch(/\.w-wake-fields\s*>\s*\.w-btn\s*\{[^}]*margin-left:\s*auto[^}]*flex:\s*none/);
});
