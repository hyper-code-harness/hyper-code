// chat.modelChipDraw draws the model and effort chips from literal values, with no database (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx, mkTestCtx } from "../_testCtx.entry";

const label = (html: string, part: string) => new RegExp(`data-chat-part="${part}"[^>]*>.*?<span class="w-disclosure-label">([^<]*)<`, "s").exec(html)?.[1];
const title = (html: string, part: string) => new RegExp(`<button class="w-disclosure" title="([^"]*)"[^>]*data-chat-part="${part}"`).exec(html)?.[1];

test("the model chip names the model in words and opens the model picker; the effort chip names the level and opens the effort picker", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.chat.modelChipDraw({ agentId: "a1", model: "anthropic:claude-opus-4-5", effort: "high", applied: "high", supported: ["auto", "low", "medium", "high"] });
    expect(label(html, "model")).toBe("Opus 4.5");
    expect(title(html, "model")).toBe("Provider, account and model · anthropic:claude-opus-4-5");
    expect(label(html, "effort")).toBe("High");
    expect(title(html, "effort")).toBe("Reasoning effort · high");
    expect(html).toContain('hx-popup="agent.modelPicker" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"');
    expect(html).toContain('hx-popup="agent.effortPicker" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"');
    // The model chip comes first.
    expect(html.indexOf('data-chat-part="model"')).toBeLessThan(html.indexOf('data-chat-part="effort"'));
});

test("auto effort says what it resolves to; xhigh reads Max; an unknown level is shown as written", async () => {
    const ctx = await mkDrawCtx();
    const draw = (effort: string | undefined, applied = "") => ctx.fns.chat.modelChipDraw({ agentId: "a1", model: "openai:gpt-5", effort, applied, supported: ["auto", "low", "xhigh"] }) as string;
    expect(label(draw(undefined, "medium"), "effort")).toBe("Auto");
    expect(title(draw(undefined, "medium"), "effort")).toBe("Reasoning effort · auto → medium");
    expect(label(draw("xhigh"), "effort")).toBe("Max");
    expect(label(draw("turbo"), "effort")).toBe("turbo");
    expect(label(draw("low"), "model")).toBe("Gpt 5");
});

test("a model with no levels to choose from has no effort chip; the model name is escaped", async () => {
    const ctx = await mkDrawCtx();
    for (const supported of [undefined, [], ["auto", "off"]]) {
        const html: string = ctx.fns.chat.modelChipDraw({ agentId: "a1", model: "mock:test", supported });
        expect(html).toContain('data-chat-part="model"');
        expect(html).not.toContain('data-chat-part="effort"');
    }
    const html: string = ctx.fns.chat.modelChipDraw({ agentId: 'a"1', model: 'x:<b>"m' });
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;b&gt;");
    expect(html).not.toContain('a"1');
});

test("chat.modelChip reads the agent and draws exactly what chat.modelChipDraw draws; without a database it fails, the Draw does not", async () => {
    const ctx: any = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "anthropic:claude-opus-4-5" });
    const caps = await ctx.fns.llm.reasoningCapabilities({ model: agent.model });
    const r = await ctx.fns.llm.resolveReasoningEffort({ model: agent.model, effort: "auto" });
    expect(await ctx.fns.chat.modelChip({ agentId: agent.id }))
        .toBe(ctx.fns.chat.modelChipDraw({ agentId: agent.id, model: agent.model, effort: "auto", applied: r.applied, supported: caps.supported }));
    expect(await ctx.fns.chat.modelChip({ agentId: "nobody" })).toBe("");
    const board = await mkDrawCtx();
    await expect(board.fns.chat.modelChip({ agentId: agent.id })).rejects.toThrow();
});
