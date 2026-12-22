import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

// A hidden /btw fork must send the parent's request prefix byte for byte — system prompt and the start of the
// history — or its first request writes the whole chat to the prompt cache again (22.12: 650K tokens per /btw).
// Self-compaction set for the parent only, a fold, a project and meta all shape the prompt.
test("a hidden fork sends its parent's system prompt and history prefix", async () => {
    const ctx: any = await mkTestCtx();
    const dir = `${process.cwd()}/.test-tmp/forkRequest-${Date.now()}`;
    const project = await ctx.fns.project.create({ slug: "promptCache", title: "Prompt cache", defaultDir: dir, createDir: true });
    const parent = await ctx.fns.agent.start({ model: "mock:test", meta: { profile: "x" }, projectId: project.id });
    for (let i = 0; i < 4; i++) {
        await ctx.fns.session.appendMessage({ id: parent.id, message: { role: "user", content: `question ${i}` } });
        await ctx.fns.session.appendMessage({ id: parent.id, message: { role: "assistant", content: `answer ${i}` } });
    }
    await ctx.fns.settings.set({ module: "agent", scopeType: "agent", scopeId: parent.id, key: "selfCompaction", value: true });
    await ctx.fns.agent.fold({ agentId: parent.id, from: 0, to: 1, summary: "first exchange folded" });
    const fork = await ctx.fns.session.fork({ id: parent.id, visibility: "hidden" });
    const live = async (id: string) => ctx.fns.agent.getLive({ id, touch: false });
    const p = await ctx.fns.agent.buildLlmRequest({ agent: await live(parent.id) });
    const f = await ctx.fns.agent.buildLlmRequest({ agent: await live(fork.id) });
    expect(f.system).toBe(p.system);
    expect(JSON.stringify(f.messages.slice(0, p.cacheableMessageCount))).toBe(JSON.stringify(p.messages.slice(0, p.cacheableMessageCount)));
    expect(await ctx.fns.agent.selfCompactionConfig({ agentId: fork.id })).toMatchObject({ enabled: true });
    expect(await ctx.fns.agent.promptLineage({ agentId: fork.id })).toEqual([fork.id, parent.id]);
    const rows = await ctx.fns.procs.db.select({ sql: "SELECT id, project_id, meta FROM agents WHERE id IN (?, ?) ORDER BY id = ?", params: [parent.id, fork.id, fork.id] });
    expect(rows[1].project_id).toBe(rows[0].project_id);
    expect(String(rows[1].meta)).toBe(String(rows[0].meta));
});

test("a delegated team member keeps its own settings", async () => {
    const ctx: any = await mkTestCtx();
    const parent = await ctx.fns.agent.start({ model: "mock:test" });
    await ctx.fns.settings.set({ module: "agent", scopeType: "agent", scopeId: parent.id, key: "selfCompaction", value: true });
    const member = await ctx.fns.session.fork({ id: parent.id, visibility: "team" });
    expect(await ctx.fns.agent.promptLineage({ agentId: member.id })).toEqual([member.id]);
    expect((await ctx.fns.agent.selfCompactionConfig({ agentId: member.id })).enabled).toBe(false);
});
