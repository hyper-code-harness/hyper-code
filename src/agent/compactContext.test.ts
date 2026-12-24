import { describe, test, expect } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

async function seeded(ctx: any) {
  const agent = await ctx.fns.agent.start({ model: "lmstudio:test", title: "compact test", workspaceDir: process.cwd() });
  for (let i = 0; i < 12; i++) await ctx.fns.session.appendMessage({ id: agent.id, message: { role: i % 2 ? "assistant" : "user", content: `${i}:` + "x".repeat(16000) } });
  await ctx.fns.session.syncAgentState({ agent });
  return agent;
}

describe("agent.compactContext", () => {
  test("activates summary plus verbatim tail without changing root", async () => {
    const ctx = await mkTestCtx();
    const agent = await seeded(ctx);
    const before = await ctx.fns.session.getMessages({ id: agent.id });
    let summarizerSession: any;
    ctx.state.registry.llm.call = (_ctx: any, session: any) => {
      summarizerSession = session;
      return { text: "handoff summary", finishReason: "stop", usage: {}, raw: {} };
    };
    const result = await ctx.fns.agent.compactContext({ agent });
    expect(result.status).toBe("compacted");
    expect(summarizerSession.agentId).toBe(agent.sleepContext.generations.at(-1).contextAgentId);
    expect(summarizerSession.agent.parentId).toBe(agent.id);
    expect(await ctx.fns.session.getMessages({ id: agent.id })).toEqual(before);
    const request = await ctx.fns.agent.buildLlmRequest({ agent });
    const summaryAt = request.messages.findIndex((m: any) => String(m.content).endsWith("handoff summary"));
    expect(summaryAt).toBeGreaterThanOrEqual(0);
    // The seeded transcript ends on an assistant message, so buildLlmRequest
    // closes the request with its synthetic "keep going" user turn (never
    // persisted). The verbatim tail is everything between summary and it.
    expect(request.messages.at(-1)!.role).toBe("user");
    expect(request.messages.slice(summaryAt + 1, -1).map((m: any) => m.content)).toEqual(before.slice(agent.sleepContext.generations.at(-1).tailStart).map((m: any) => m.content));
    const child = (await ctx.fns.procs.db.select({ sql: "SELECT parent_id, fork_offset, scratchpad, visibility FROM agents WHERE id = ?", params: [agent.sleepContext.generations.at(-1).contextAgentId] }) as any[])[0];
    expect(child.visibility).toBe("hidden");
    expect(Number(child.fork_offset)).toBe(0);
    const childScratchpad = typeof child.scratchpad === "string" ? JSON.parse(child.scratchpad) : child.scratchpad;
    expect(childScratchpad.compaction.status).toBe("draft");
    expect(await ctx.fns.agent.team({ agent })).toHaveLength(0);
  });

  test("an image kept as a file is left out of the summary request, like an inline one", async () => {
    const ctx = await mkTestCtx();
    const agent = await seeded(ctx);
    const parts = [{ type: "text", text: "caption" }, { type: "image_ref", attachmentId: "ref-1", fileName: "read-shot.png", mimeType: "image/png", size: 10, view: "shown" }];
    await ctx.fns.procs.db.run({ sql: "UPDATE messages SET content = ? WHERE agent_id = ? AND idx = 0", params: [JSON.stringify(parts), agent.id] });
    let sent = "";
    ctx.state.registry.llm.call = (_ctx: any, _session: any, opts: any) => { sent = JSON.stringify(opts); return { text: "summary", finishReason: "stop", usage: {}, raw: {} }; };
    expect((await ctx.fns.agent.compactContext({ agent })).status).toBe("compacted");
    expect(sent).toContain("caption");
    expect(sent).toContain("[image omitted]");
    expect(sent).not.toContain("ref-1");
  });

  test("a running turn compacts itself with its run token; any other token is refused", async () => {
    const ctx = await mkTestCtx();
    const agent = await seeded(ctx);
    const token = crypto.randomUUID();
    await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'running', run_token = ? WHERE id = ?", params: [token, agent.id] });
    ctx.state.registry.llm.call = () => ({ text: "mid-run summary", finishReason: "stop", usage: {}, raw: {} });
    await expect(ctx.fns.agent.compactContext({ agent })).rejects.toThrow("agent is running");
    await expect(ctx.fns.agent.compactContext({ agent, runToken: crypto.randomUUID() })).rejects.toThrow("no longer current");
    const result = await ctx.fns.agent.compactContext({ agent, runToken: token });
    expect(result.status).toBe("compacted");
    const row = (await ctx.fns.procs.db.select({ sql: "SELECT run_state, run_token FROM agents WHERE id = ?", params: [agent.id] }))[0];
    expect(row).toEqual({ run_state: "running", run_token: token });
    const request = await ctx.fns.agent.buildLlmRequest({ agent });
    expect(request.messages.some((m: any) => String(m.content).endsWith("mid-run summary"))).toBe(true);
  });

  test("tail boundary includes an assistant tool call before its result", async () => {
    const ctx = await mkTestCtx();
    const agent = await seeded(ctx);
    await ctx.fns.session.appendMessage({ id: agent.id, message: { role: "assistant", content: "", tool_calls: [{ id: "c1", name: "x", args: {} }] } });
    await ctx.fns.session.appendMessage({ id: agent.id, message: { role: "tool", content: "ok", tool_call_id: "c1" } });
    await ctx.fns.session.syncAgentState({ agent });
    ctx.state.registry.llm.call = () => ({ text: "summary", finishReason: "stop", usage: {}, raw: {} });
    await ctx.fns.agent.compactContext({ agent });
    const root = await ctx.fns.session.getMessages({ id: agent.id });
    const tail = root.slice(agent.sleepContext.generations.at(-1).tailStart);
    expect(tail.some((m: any) => m.tool_calls?.[0]?.id === "c1")).toBe(true);
    expect(tail.some((m: any) => m.tool_call_id === "c1")).toBe(true);
  });

  test("marks draft stale when root changes during summarization", async () => {
    const ctx = await mkTestCtx();
    const agent = await seeded(ctx);
    ctx.state.registry.llm.call = async () => {
      await ctx.fns.session.appendMessage({ id: agent.id, message: { role: "user", content: "concurrent" } });
      return { text: "stale summary", finishReason: "stop", usage: {}, raw: {} };
    };
    const result = await ctx.fns.agent.compactContext({ agent });
    expect(result.status).toBe("stale");
    expect(agent.sleepContext.activeRevision).toBeNull();
    expect(agent.sleepContext.generations.at(-1).status).toBe("stale");
  });

  test("repeated compaction summarizes the active effective projection and survives reload", async () => {
    const ctx = await mkTestCtx();
    const agent = await seeded(ctx);
    const inputs: string[] = [];
    ctx.state.registry.llm.call = (_c: any, _s: any, opts: any) => {
      inputs.push(String(opts.user));
      return { text: inputs.length === 1 ? "summary one" : "summary two", finishReason: "stop", usage: {}, raw: {} };
    };
    expect((await ctx.fns.agent.compactContext({ agent })).status).toBe("compacted");
    for (let i = 0; i < 8; i++) await ctx.fns.session.appendMessage({ id: agent.id, message: { role: i % 2 ? "assistant" : "user", content: `new-${i}:` + "y".repeat(16000) } });
    await ctx.fns.session.syncAgentState({ agent });
    expect((await ctx.fns.agent.compactContext({ agent })).status).toBe("compacted");
    expect(inputs[1]).toContain("summary one");
    const loaded = await ctx.fns.session.load({ id: agent.id });
    expect(loaded!.sleepContext.activeRevision).toBe(2);
    const request = await ctx.fns.agent.buildLlmRequest({ agent: loaded! });
    expect(request.messages.some((m: any) => String(m.content).endsWith("summary two"))).toBe(true);
  });


  test.each(["failed", "stale"] as const)("retains the active checkpoint through repeated %s drafts and reloads", async (outcome) => {
    const ctx = await mkTestCtx();
    const agent = await seeded(ctx);
    ctx.state.registry.llm.call = () => ({ text: "retained checkpoint", finishReason: "stop", usage: {}, raw: {} });
    expect((await ctx.fns.agent.compactContext({ agent })).status).toBe("compacted");
    const active = structuredClone(agent.sleepContext.generations[0]);
    for (let i = 0; i < 8; i++) await ctx.fns.session.appendMessage({ id: agent.id, message: { role: i % 2 ? "assistant" : "user", content: `new-${i}:` + "y".repeat(16000) } });
    await ctx.fns.session.syncAgentState({ agent });

    const expectCheckpoint = async (current: any) => {
      expect(current.sleepContext.mode).toBe("compact");
      expect(current.sleepContext.activeRevision).toBe(active.revision);
      expect(current.sleepContext.generations.find((g: any) => g.revision === active.revision)).toEqual(active);
      expect(current.sleepContext.generations.length).toBeLessThanOrEqual(8);
      const projection = await ctx.fns.agent.contextProjection({ agentId: current.id, model: current.model, sleepContext: current.sleepContext });
      expect(projection.generation?.revision).toBe(active.revision);
      expect(projection.tailStart).toBe(active.tailStart);
      expect(String(projection.messages[0].content)).toContain("retained checkpoint");
      expect(projection.messages.slice(1)).toEqual(projection.history.slice(active.tailStart));
    };
    ctx.state.registry.llm.call = async (_c: any, _s: any, opts: any) => {
      // The persisted draft must retain the active checkpoint even before cleanup.
      await expectCheckpoint(await ctx.fns.session.load({ id: agent.id }));
      expect(String(opts.user)).toContain("retained checkpoint");
      if (outcome === "failed") throw new Error("retry failed");
      await ctx.fns.session.appendMessage({ id: agent.id, message: { role: "user", content: "concurrent" } });
      return { text: "stale checkpoint", finishReason: "stop", usage: {}, raw: {} };
    };
    for (let attempt = 0; attempt < 10; attempt++) {
      if (outcome === "failed") await expect(ctx.fns.agent.compactContext({ agent })).rejects.toThrow("retry failed");
      else expect((await ctx.fns.agent.compactContext({ agent })).status).toBe("stale");
      expect(agent.sleepContext.draftRevision).toBeNull();
      expect(agent.sleepContext.generations.at(-1).status).toBe(outcome);
      expect(agent.sleepContext.generations.at(-1).revision).toBe(active.revision + attempt + 1);
      await expectCheckpoint(agent);
      await expectCheckpoint(await ctx.fns.session.load({ id: agent.id }));
    }
    expect(agent.sleepContext.generations.map((g: any) => g.revision)).toEqual([1, 5, 6, 7, 8, 9, 10, 11]);
    const request = await ctx.fns.agent.buildLlmRequest({ agent: await ctx.fns.session.load({ id: agent.id }) });
    expect(request.messages.some((m: any) => String(m.content).endsWith("retained checkpoint"))).toBe(true);
    expect(request.messages.some((m: any) => String(m.content) === "0:" + "x".repeat(16000))).toBe(false);

    ctx.state.registry.llm.call = () => ({ text: "replacement checkpoint", finishReason: "stop", usage: {}, raw: {} });
    expect(await ctx.fns.agent.compactContext({ agent })).toMatchObject({ status: "compacted", revision: 12 });
    const loaded = await ctx.fns.session.load({ id: agent.id });
    expect(loaded.sleepContext.activeRevision).toBe(12);
    expect(loaded.sleepContext.draftRevision).toBeNull();
    expect(loaded.sleepContext.generations).toHaveLength(8);
  }, 30000);


  test("does not send unsupported sampling parameters to the summarizer", async () => {
    const ctx = await mkTestCtx();
    const agent = await seeded(ctx);
    let callOpts: any;
    ctx.state.registry.llm.call = (_c: any, _s: any, opts: any) => {
      callOpts = opts;
      return { text: "summary", finishReason: "stop", usage: {}, raw: {} };
    };
    await ctx.fns.agent.compactContext({ agent });
    expect(callOpts.temperature).toBeUndefined();
  });


  test("uses native server compaction for Codex and replays its opaque checkpoint", async () => {
    const ctx = await mkTestCtx();
    const agent = await seeded(ctx);
    agent.model = "codex:gpt-test";
    await ctx.fns.session.save({ agent });
    let compactOpts: any;
    ctx.state.registry.llm.compactCodex = (_c: any, _s: any, opts: any) => {
      compactOpts = opts;
      return { item: { type: "compaction", id: "cmp", encrypted_content: "opaque" }, responseId: "resp", usage: { prompt_tokens: 10, completion_tokens: 1 } };
    };
    ctx.state.registry.llm.call = () => { throw new Error("text summarizer must not run"); };
    const result = await ctx.fns.agent.compactContext({ agent });
    expect(result.status).toBe("compacted");
    expect(compactOpts.model).toBe("codex:gpt-test");
    const generation = agent.sleepContext.generations.at(-1);
    const stored = await ctx.fns.session.getMessages({ id: generation.contextAgentId });
    expect(stored[0].message_type).toBe("codex_compaction");
    const request = await ctx.fns.agent.buildLlmRequest({ agent });
    const converted = ctx.fns.llm.toCodexInput({ messages: request.messages });
    expect(converted.input).toContainEqual({ type: "compaction", id: "cmp", encrypted_content: "opaque" });
  });


  test("summarizer failure leaves no active projection", async () => {
    const ctx = await mkTestCtx();
    const agent = await seeded(ctx);
    ctx.state.registry.llm.call = () => { throw new Error("boom"); };
    await expect(ctx.fns.agent.compactContext({ agent })).rejects.toThrow("boom");
    expect(agent.sleepContext.activeRevision).toBeNull();
    expect(agent.sleepContext.generations.at(-1).status).toBe("failed");
  });
});
