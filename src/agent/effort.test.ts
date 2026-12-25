import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

describe("agent reasoning effort", () => {
    test("persists preference and reports model-safe applied effort", async () => {
        const ctx:any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "anthropic-oauth:claude-sonnet-4-6" });
        const result = await ctx.fns.agent.setReasoningEffort({ id: agent.id, effort: "xhigh" });
        expect(result).toMatchObject({ requested: "xhigh", applied: "high", downgraded: true });
        expect((await ctx.fns.session.load({ id: agent.id })).reasoningEffort).toBe("xhigh");
    });

    test("HTTP route changes only the selected agent", async () => {
        const ctx:any = await mkTestCtx();
        const one = await ctx.fns.agent.start({ model: "codex:gpt-5.6-sol" });
        const two = await ctx.fns.agent.start({ model: "codex:gpt-5.6-sol" });
        const response = await ctx.fns.procs.http.dispatch({ url: `/agent/${one.id}/effort`, method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "effort=high" });
        expect(response.status).toBe(204);
        expect((await ctx.fns.session.load({ id: one.id })).reasoningEffort).toBe("high");
        expect((await ctx.fns.session.load({ id: two.id })).reasoningEffort).toBe("auto");
    });

    test("picker offers only the levels the model supports, each in words, with the one asked for marked", async () => {
        const ctx:any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "anthropic-oauth:claude-sonnet-4-6" });
        // The picker as its model (docs/draw-functions.md): the words, not the markup.
        const picker = () => ctx.fns.agent.effortPicker({ agentId: agent.id, onlyModel: true });
        expect(await picker()).toEqual({ agentId: agent.id, model: "anthropic-oauth:claude-sonnet-4-6", levels: [
            { effort: "auto", label: "Auto", detail: "Model recommendation · medium", icon: "magic-wand", current: true },
            { effort: "off", label: "Off", detail: "Fastest; no deliberate reasoning", icon: "lightning", current: false },
            { effort: "low", label: "Low", detail: "Fast and quota-conscious", icon: "leaf", current: false },
            { effort: "medium", label: "Medium", detail: "Balanced for most work", icon: "scales", current: false },
            { effort: "high", label: "High", detail: "Hard debugging and planning", icon: "brain", current: false },
        ] });
        // A level the model does not have is said so: it applies the nearest one it has.
        agent.reasoningEffort = "xhigh";
        const downgraded = await picker();
        expect(downgraded.levels.filter((l: any) => l.current)).toEqual([]);
        expect(downgraded.note).toBe("Requested xhigh; this model applies high.");
        // What the popup shows is exactly that model, drawn; an unknown agent has no picker.
        expect(await (await ctx.fns.agent.effortPicker({ agentId: agent.id })).text()).toBe(ctx.fns.agent.effortPickerDraw(downgraded));
        expect(await ctx.fns.agent.effortPicker({ agentId: "nobody", onlyModel: true })).toBeNull();
        expect((await ctx.fns.agent.effortPicker({ agentId: "nobody" })).status).toBe(404);
    });

    test("Claude 5 offers low…max without off; auto keeps the model's own thinking", async () => {
        const ctx:any = await mkTestCtx();
        const caps = await ctx.fns.llm.reasoningCapabilities({ model: "claude-code:claude-opus-5-5" });
        expect(caps.supported).toEqual(["auto", "low", "medium", "high", "xhigh", "max"]);
        expect((await ctx.fns.llm.resolveReasoningEffort({ model: "claude-code:claude-opus-5-5", effort: "auto" })).applied).toBe("off");
        expect((await ctx.fns.llm.reasoningCapabilities({ model: "claude-code:claude-sonnet-5" })).supported).not.toContain("xhigh");
    });

    test("a Claude 5 picker names xHigh and Max separately and does not repeat the chosen level under Auto", async () => {
        const ctx:any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "claude-code:claude-opus-5-6" });
        await ctx.fns.agent.setReasoningEffort({ id: agent.id, effort: "max" });
        const { levels } = await ctx.fns.agent.effortPicker({ agentId: agent.id, onlyModel: true });
        expect(levels.map((l: any) => l.label)).toEqual(["Auto", "Low", "Medium", "High", "xHigh", "Max"]);
        expect(levels.find((l: any) => l.current).effort).toBe("max");
        expect(levels[0].detail).toBe("The model's own default");
    });
});
