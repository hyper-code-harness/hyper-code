// chat.modelChipDraw places the model of the two chips, written by hand, with no database (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

const model = { name: "Opus 4.5", route: "anthropic:claude-opus-4-5", title: "Provider, account and model · anthropic:claude-opus-4-5", label: "Change model: anthropic:claude-opus-4-5" };
const effort = { name: "High", title: "Reasoning effort · high", label: "Change reasoning effort: high" };
const chip = (html: string, part: string) => new RegExp(`<button class="w-disclosure" title="([^"]*)"[^>]*aria-label="([^"]*)" data-chat-part="${part}"[^>]*>.*?<span class="w-disclosure-label">([^<]*)<`, "s").exec(html)?.slice(1, 4);

test("each chip shows its words as given and opens its picker for the agent; the model chip comes first", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.chat.modelChipDraw({ agentId: "a1", model, effort });
    expect(chip(html, "model")).toEqual([model.title, model.label, "Opus 4.5"]);
    expect(chip(html, "effort")).toEqual([effort.title, effort.label, "High"]);
    expect(html).toContain('hx-popup="agent.modelPicker" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"');
    expect(html).toContain('hx-popup="agent.effortPicker" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"');
    expect(html.indexOf('data-chat-part="model"')).toBeLessThan(html.indexOf('data-chat-part="effort"'));
    // The route picks the provider's logo.
    expect(html).toContain('aria-label="Model: anthropic:claude-opus-4-5"');
});

test("without an effort in the model only the model chip is drawn; what is given is escaped, not interpreted", async () => {
    const ctx = await mkDrawCtx();
    const alone: string = ctx.fns.chat.modelChipDraw({ agentId: "a1", model });
    expect(alone).toContain('data-chat-part="model"');
    expect(alone).not.toContain('data-chat-part="effort"');
    const odd: string = ctx.fns.chat.modelChipDraw({ agentId: 'a"1', model: { ...model, name: "<b>x</b>" }, effort: { ...effort, name: "a & b" } });
    expect(odd).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(odd).toContain("a &amp; b");
    expect(odd).not.toContain('a"1');
});
