// chat.modelChip says the model of the two chips of the chat input; the test reads the words, not the markup
// (docs/draw-functions.md). It also holds the type check of the pair: tsc compiles this file.
import { expect, test } from "bun:test";
import { mkDrawCtx, mkTestCtx } from "../_testCtx.entry";

test("the model is named in words, with its route in the tooltip; the effort chip says the level asked for", async () => {
    const ctx: any = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "anthropic:claude-opus-4-6" });
    const chips = () => ctx.fns.chat.modelChip({ agentId: agent.id, onlyModel: true });
    // Auto says what it resolves to for this model.
    expect(await chips()).toEqual({
        agentId: agent.id,
        model: { name: "Opus 4.6", route: "anthropic:claude-opus-4-6", title: "Provider, account and model · anthropic:claude-opus-4-6", label: "Change model: anthropic:claude-opus-4-6" },
        effort: { name: "Auto", title: "Reasoning effort · auto → medium", label: "Change reasoning effort: auto" },
    });
    agent.reasoningEffort = "high";
    expect((await chips()).effort).toEqual({ name: "High", title: "Reasoning effort · high", label: "Change reasoning effort: high" });
    // xhigh and max are two levels with two names.
    agent.reasoningEffort = "xhigh";
    expect((await chips()).effort).toEqual({ name: "xHigh", title: "Reasoning effort · xhigh", label: "Change reasoning effort: xhigh" });
    agent.reasoningEffort = "max";
    expect((await chips()).effort).toEqual({ name: "Max", title: "Reasoning effort · max", label: "Change reasoning effort: max" });
});

test("a model with no levels to choose from has no effort chip; an unknown agent has no chips", async () => {
    const ctx: any = await mkTestCtx();
    const plain = await ctx.fns.agent.start({ model: "mock:test" });
    const chips = await ctx.fns.chat.modelChip({ agentId: plain.id, onlyModel: true });
    expect(chips).toEqual({ agentId: plain.id, model: { name: "Test", route: "mock:test", title: "Provider, account and model · mock:test", label: "Change model: mock:test" } });
    const gpt = await ctx.fns.agent.start({ model: "codex:gpt-5" });
    expect((await ctx.fns.chat.modelChip({ agentId: gpt.id, onlyModel: true })).model.name).toBe("Gpt 5");
    expect(await ctx.fns.chat.modelChip({ agentId: "nobody", onlyModel: true })).toBeNull();
    expect(await ctx.fns.chat.modelChip({ agentId: "nobody" })).toBe("");
});

test("what the chat shows is exactly the model, drawn; the type follows the flag; a board cannot call the main function", async () => {
    const ctx: Context = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "anthropic:claude-opus-4-6" });
    // Checked by tsc, with no `as`: a plain call is the HTML, `onlyModel: true` is the model (or null).
    const html: string = await ctx.fns.chat.modelChip({ agentId: agent.id });
    const model = await ctx.fns.chat.modelChip({ agentId: agent.id, onlyModel: true });
    const name: string | undefined = model?.model.name;
    // @ts-expect-error — with the flag the result is the model, not a string
    const wrong: string = await ctx.fns.chat.modelChip({ agentId: agent.id, onlyModel: true });
    expect(name).toBe("Opus 4.6");
    expect(wrong).toEqual(model as any);
    expect(html).toBe(ctx.fns.chat.modelChipDraw(model!));
    // The main function reads; on a board's ctx (no database, empty state) only the Draw works.
    const board = await mkDrawCtx();
    await expect(board.fns.chat.modelChip({ agentId: agent.id })).rejects.toThrow();
    expect(board.fns.chat.modelChipDraw(model)).toBe(html);
});
