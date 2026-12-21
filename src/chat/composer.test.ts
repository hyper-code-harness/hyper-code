// chat.composer is a page made of parts: its model is the models of its parts, each asked from that part's main
// function with onlyModel (docs/draw-functions.md). The test reads the model, not the markup.
import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

test("the box's model is its parts' models — the same each part gives alone; a part with nothing to show is null", async () => {
    const ctx: any = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "anthropic:claude-opus-4-6" });
    const id: string = agent.id;
    const part = { agentId: id, onlyModel: true };
    const box = () => ctx.fns.chat.composer(part);

    // A fresh chat: chips, the "no goal" and "no plan" buttons, a dimmed alarm, the send button; nothing to count yet.
    let model = await box();
    expect(model).toEqual({
        agentId: id,
        chip: await ctx.fns.chat.modelChip(part),
        goal: { agentId: id, status: "none", label: "No goal — click to set one" },
        plan: { agentId: id, status: "none", title: "No plan — click to add tasks" },
        team: null, ring: null, queue: null,
        jobs: { agentId: id, wake: { icon: "alarm", idle: true, label: "No wake-ups — click to add one" } },
        stop: { agentId: id, part: "stop", busy: false },
        inject: { above: false, trigger: expect.any(String), panel: expect.any(String) },
        tools: expect.any(Array),
    });
    expect(model.chip.model.name).toBe("Opus 4.6");

    // The chat gets a goal, a plan, an answer and a run: every part of the box follows its own main function.
    await ctx.fns.agent.setGoal({ id, statement: "ship the release", iterations: 3, enabled: true });
    await ctx.fns.session.plan({ agent, title: "Release", tasks: [{ id: "build", title: "Build it" }, { id: "test", title: "Test it" }] });
    await ctx.fns.session.appendEvent({ id, event: { type: "assistant", text: "ok", usage: { prompt_tokens: 150_000, completion_tokens: 0 } } });
    await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'running', run_started_at = ? WHERE id = ?", params: [Date.now(), id] });
    model = await box();
    expect(model.goal).toEqual({ agentId: id, status: "active", tone: "info", label: "Goal active: ship the release — click to edit" });
    expect(model.plan).toEqual({ agentId: id, status: "working", count: "0/2", tone: "info", title: "Release · 0 of 2 tasks done · now: Build it — click to open" });
    expect(model.ring).toMatchObject({ tone: "warning", title: "Context 150k of 200k · 75% — click to compact" });
    expect(model.stop).toEqual({ agentId: id, part: "stop", busy: true });

    // What the chat shows is exactly that model, drawn — and the chat column holds it.
    const html = await ctx.fns.chat.composer({ agentId: id });
    expect(html).toBe(await ctx.fns.chat.composerDraw(model));
    expect(await ctx.fns.ui.chatColumn({ agentId: id })).toContain(html);
});

test("a custom prompt inject takes the line above the text; an unknown chat has no box", async () => {
    const ctx: any = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    const box = () => ctx.fns.chat.composer({ agentId: agent.id, onlyModel: true });
    expect((await box()).inject.above).toBe(false);
    agent.statusLineMode = "custom";
    agent.statusLine = "be brief";
    expect((await box()).inject).toMatchObject({ above: true, trigger: expect.stringContaining("be brief") });
    expect(await ctx.fns.chat.composer({ agentId: "no-such-chat", onlyModel: true })).toBeNull();
    expect(await ctx.fns.chat.composer({ agentId: "no-such-chat" })).toBe("");
});
