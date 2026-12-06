import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

// agent.run keeps a long turn inside the model's window: a request the provider refuses as too large is
// compacted and asked again (once), and a large last request triggers compaction between tool batches.
const overflowError = () => Object.assign(new Error("codex: request exceeds the context window — compaction required"), {
    failure: { kind: "overflow", provider: "codex", retryable: false, message: "codex: request exceeds the context window — compaction required" },
});

async function setup() {
    const ctx: any = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    await ctx.fns.session.appendMessage({ id: agent.id, message: { role: "user", content: "do the work" } });
    await ctx.fns.session.syncAgentState({ agent });
    agent.currentJobId = crypto.randomUUID();
    const compactions: any[] = [];
    ctx.state.registry.agent.autoCompactIfNeeded = async (_c: any, _s: any, o: any) => { compactions.push({ runToken: o.runToken, force: !!o.force }); return { status: "compacted", estimatedTokens: 1 }; };
    return { ctx, agent, compactions };
}

describe("agent.run context overflow", () => {
    test("a refused request is compacted and the same step asked again", async () => {
        const { ctx, agent, compactions } = await setup();
        let calls = 0;
        ctx.state.registry.llm.stream = async () => {
            if (++calls === 1) throw overflowError();
            return { text: "done", usage: { prompt_tokens: 10, completion_tokens: 2 }, finishReason: "stop", toolCalls: [] };
        };
        const result = await ctx.fns.agent.run({ agent, userText: "", userMessageAlreadyAppended: true });
        expect(result.text).toBe("done");
        expect(calls).toBe(2);
        expect(compactions).toEqual([{ runToken: agent.currentJobId, force: true }]);
    });

    test("a second overflow in a row fails the run instead of looping", async () => {
        const { ctx, agent, compactions } = await setup();
        let calls = 0;
        ctx.state.registry.llm.stream = async () => { calls++; throw overflowError(); };
        await expect(ctx.fns.agent.run({ agent, userText: "", userMessageAlreadyAppended: true })).rejects.toThrow("exceeds the context window");
        expect(calls).toBe(2);
        expect(compactions).toHaveLength(1);
    });

    test("a large request compacts between tool batches", async () => {
        const { ctx, agent, compactions } = await setup();
        let calls = 0;
        ctx.state.registry.llm.stream = async () => {
            if (++calls === 1) return { text: "", usage: { prompt_tokens: 400_000, completion_tokens: 10 }, finishReason: "tool_calls", toolCalls: [{ id: "c1", name: "unknown_tool_for_test", args: {} }] };
            return { text: "done", usage: { prompt_tokens: 10, completion_tokens: 2 }, finishReason: "stop", toolCalls: [] };
        };
        const result = await ctx.fns.agent.run({ agent, userText: "", userMessageAlreadyAppended: true });
        expect(result.text).toBe("done");
        expect(compactions).toEqual([{ runToken: agent.currentJobId, force: false }]);
    });
});
