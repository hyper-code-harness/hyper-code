// chat.contextRing says the model of the context ring from the usage of the agent's last answer; the test reads the
// numbers and words, not the markup (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

test("the ring says how full the window was on the last answer: share, colour by 70 % and 90 %, exact numbers in the tooltip", async () => {
    const ctx: any = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "anthropic:claude-opus-4-5" });   // a 200k window
    const ring = () => ctx.fns.chat.contextRing({ agentId: agent.id, onlyModel: true });
    const answer = (prompt: number, completion: number) => ctx.fns.session.appendEvent({ id: agent.id, event: { type: "assistant", text: "ok", usage: { prompt_tokens: prompt, completion_tokens: completion } } });
    // Before the first answer there is no ring.
    expect(await ring()).toBeNull();
    expect(await ctx.fns.chat.contextRing({ agentId: agent.id })).toBe("");

    await answer(70_000, 6_000);
    let model = await ring();
    expect(model).toMatchObject({ agentId: agent.id, tone: "neutral", title: "Context 76k of 200k · 38% — click to compact" });
    expect(model.value).toBeCloseTo(38, 6);
    expect(model.label).toBeUndefined();
    // What the chat shows is exactly that model, drawn.
    expect(await ctx.fns.chat.contextRing({ agentId: agent.id })).toBe(ctx.fns.chat.contextRingDraw(model));

    // Only the last answer counts.
    await answer(150_000, 0);
    expect(await ring()).toMatchObject({ tone: "warning", title: "Context 150k of 200k · 75% — click to compact" });
    await answer(189_000, 1_000);
    expect(await ring()).toMatchObject({ tone: "danger", title: "Context 190k of 200k · 95% — click to compact" });
    // Past the window the ring is full, and the tooltip still says the real count.
    await answer(250_000, 0);
    model = await ring();
    expect(model).toMatchObject({ tone: "danger", title: "Context 250k of 200k · 100% — click to compact" });
    expect(model.value).toBe(100);
});

test("for a model whose window is not known the ring shows the token count alone; under a thousand it is said in full", async () => {
    const ctx: any = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    const answer = (prompt: number) => ctx.fns.session.appendEvent({ id: agent.id, event: { type: "assistant", text: "ok", usage: { prompt_tokens: prompt, completion_tokens: 0 } } });
    await answer(12_400);
    expect(await ctx.fns.chat.contextRing({ agentId: agent.id, onlyModel: true })).toEqual({ agentId: agent.id, value: 0, tone: "neutral", label: "12k", title: "Context 12k tokens — click to compact" });
    await answer(900);
    expect(await ctx.fns.chat.contextRing({ agentId: agent.id, onlyModel: true })).toMatchObject({ label: "900", title: "Context 900 tokens — click to compact" });
    expect(await ctx.fns.chat.contextRing({ agentId: "nobody", onlyModel: true })).toBeNull();
});
