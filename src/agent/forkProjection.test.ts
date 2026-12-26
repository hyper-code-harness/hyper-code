import { test, expect } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

// A fork sees what its parent's model sees: the parent's folds are applied to the inherited prefix, so a side
// question asked from a big self-compacted chat does not resend the whole raw transcript (btw, 22.12: "request
// exceeds the context window").
async function parentWithFold() {
    const ctx: any = await mkTestCtx();
    const parent = await ctx.fns.agent.start({ model: "mock:x" });
    const add = async (id: string, m: any) => (await ctx.fns.session.appendMessage({ id, message: m })).idx;
    const h1 = await add(parent.id, { role: "user", content: "read the logs" });
    await add(parent.id, { role: "assistant", content: "", tool_calls: [{ id: "c1", name: "bash", args: { command: "cat log" } }] });
    await add(parent.id, { role: "tool", tool_call_id: "c1", content: "HUGE LOG ".repeat(2000) });
    const a2 = await add(parent.id, { role: "assistant", content: "The logs show a timeout in claim." });
    await add(parent.id, { role: "user", content: "ok, now look at the queue" });
    const folded = await ctx.fns.agent.fold({ agentId: parent.id, from: h1, to: a2, summary: "Logs: timeout in claim." });
    expect(folded.ok).toBe(true);
    return { ctx, parent, add };
}

const text = (m: any) => typeof m.content === "string" ? m.content : JSON.stringify(m.content);

test("a fork's inherited prefix carries the parent's folds, not the folded raw rows", async () => {
    const { ctx, parent, add } = await parentWithFold();
    const fork = await ctx.fns.session.fork({ id: parent.id, visibility: "hidden" });
    await add(fork.id, { role: "user", content: "btw: what was the timeout about?" });

    const parentView = await ctx.fns.agent.contextProjection({ agentId: parent.id, model: "mock:x" });
    const forkView = await ctx.fns.agent.contextProjection({ agentId: fork.id, model: "mock:x" });
    const all = forkView.messages.map(text).join("\n");

    expect(all).toContain("Logs: timeout in claim.");
    expect(all).not.toContain("HUGE LOG");
    expect(all).toContain("ok, now look at the queue");
    expect(text(forkView.messages.at(-1))).toBe("btw: what was the timeout about?");
    // The fork sees exactly the parent's view, then its own rows.
    expect(forkView.messages.slice(0, parentView.messages.length).map(text)).toEqual(parentView.messages.map(text));
    // Coordinates for compaction stay on the raw history.
    expect(forkView.inherited).toBe(5);
    expect(forkView.history.length).toBe(6);
});

test("a fork cut before the parent's later rows does not see them, folds or not", async () => {
    const { ctx, parent, add } = await parentWithFold();
    const fork = await ctx.fns.session.fork({ id: parent.id, visibility: "hidden", offset: 4 });
    await add(parent.id, { role: "assistant", content: "Queue looks fine." });
    const forkView = await ctx.fns.agent.contextProjection({ agentId: fork.id, model: "mock:x" });
    const all = forkView.messages.map(text).join("\n");
    expect(all).toContain("Logs: timeout in claim.");
    expect(all).not.toContain("HUGE LOG");
    expect(all).not.toContain("ok, now look at the queue");
    expect(all).not.toContain("Queue looks fine.");
});

test("a fork made at 0 sees nothing of its parent, not even the summary of a fold", async () => {
    const { ctx, parent, add } = await parentWithFold();
    const fork = await ctx.fns.session.fork({ id: parent.id, visibility: "hidden", offset: 0 });
    await add(fork.id, { role: "user", content: "the task" });
    expect((await ctx.fns.agent.contextProjection({ agentId: fork.id, model: "mock:x" })).messages.map(text)).toEqual(["the task"]);
});

test("a fork of a fork carries its grandparent's folds and its parent's own rows", async () => {
    const { ctx, parent, add } = await parentWithFold();
    const mid = await ctx.fns.session.fork({ id: parent.id, visibility: "hidden" });
    await add(mid.id, { role: "user", content: "mid question" });
    await add(mid.id, { role: "assistant", content: "mid answer" });
    const leaf = await ctx.fns.session.fork({ id: mid.id, visibility: "hidden" });
    await add(leaf.id, { role: "user", content: "leaf question" });
    const msgs = (await ctx.fns.agent.contextProjection({ agentId: leaf.id, model: "mock:x" })).messages.map(text);
    const all = msgs.join("\n");
    expect(all).toContain("Logs: timeout in claim.");
    expect(all).not.toContain("HUGE LOG");
    expect(msgs.slice(-3)).toEqual(["mid question", "mid answer", "leaf question"]);
});
