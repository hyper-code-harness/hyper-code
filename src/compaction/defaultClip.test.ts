import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

// $compaction_default must fit an oversized transcript (MB-sized tool dumps)
// into the summarizer's window before the first LLM call, instead of paying
// one failed call per dropped message.
describe("compaction default: oversized transcripts", () => {
    test("clips huge items and pre-trims oldest to the window budget in one call", async () => {
        const ctx: any = await mkTestCtx();
        const sent: string[] = [];
        ctx.state.registry.llm.call = async (_c: any, _s: any, o: any) => { sent.push(String(o.user)); return { text: "SUMMARY" }; };
        const compactor = ctx.fns.compaction.resolve({ model: "lmstudio:qwen3" });
        const messages: any[] = [];
        for (let i = 0; i < 80; i++) {
            messages.push({ role: "assistant", content: "", tool_calls: [{ id: `t${i}`, type: "function", function: { name: "bash", arguments: "{}" } }] });
            messages.push({ role: "tool", tool_call_id: `t${i}`, content: `dump${i}:` + "x".repeat(300_000) });
        }
        messages.push({ role: "user", content: "LATEST QUESTION" });
        const result = await compactor.compact(ctx, null, { model: "lmstudio:qwen3", sessionId: "s", instructions: "", messages });
        expect(result.summary).toBe("SUMMARY");
        expect(sent.length).toBe(1);
        const payload = sent[0]!;
        // qwen: 128k-token window * 3 chars * 0.8 budget
        expect(payload.length).toBeLessThanOrEqual(307_200);
        expect(payload).toContain("LATEST QUESTION");
        expect(payload).toContain("[clipped");
        const history = JSON.parse(payload);
        expect(history[0].role).not.toBe("tool");
    });

    test("leaves a small transcript untouched", async () => {
        const ctx: any = await mkTestCtx();
        let user = "";
        ctx.state.registry.llm.call = async (_c: any, _s: any, o: any) => { user = String(o.user); return { text: "S" }; };
        const compactor = ctx.fns.compaction.resolve({ model: "lmstudio:qwen" });
        const messages = [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }];
        await compactor.compact(ctx, null, { model: "lmstudio:qwen", sessionId: "s", instructions: "", messages });
        expect(JSON.parse(user)).toEqual(messages);
    });
});

describe("compaction overflow trimming", () => {
    test("default: an empty summary drops the older half and tries again", async () => {
        const ctx: any = await mkTestCtx();
        const seen: number[] = [];
        ctx.state.registry.llm.call = (_c: any, _s: any, o: any) => { const n = JSON.parse(o.user).length; seen.push(n); return { text: seen.length < 3 ? "" : "summary", usage: {}, raw: {} }; };
        const messages = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `m${i}` }));
        const r = await ctx.state.compaction.compactors.default.compact(ctx, null, { model: "lmstudio:test", sessionId: "s", instructions: "", messages });
        expect(r.summary).toBe("summary");
        expect(seen[0]).toBe(40);
        expect(seen[1]!).toBeLessThan(25);
        expect(seen[2]!).toBeLessThan(seen[1]!);
    });

    test("default: four empty summaries in a row fail", async () => {
        const ctx: any = await mkTestCtx();
        ctx.state.registry.llm.call = () => ({ text: "", usage: {}, raw: {} });
        const messages = Array.from({ length: 200 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `m${i}` }));
        await expect(ctx.state.compaction.compactors.default.compact(ctx, null, { model: "lmstudio:test", sessionId: "s", instructions: "", messages })).rejects.toThrow("compaction summary was empty");
    });

    test("codex: a transcript over the window is cut to fit, then trimmed on overflow", async () => {
        const ctx: any = await mkTestCtx();
        const sent: any[][] = [];
        ctx.state.registry.llm.compactCodex = (_c: any, _s: any, o: any) => {
            sent.push(o.messages);
            if (sent.length === 1) throw new Error("codex compaction 400: Your input exceeds the context window of this model.");
            return { item: { type: "compaction", encrypted_content: "enc" }, responseId: "resp_1", usage: { prompt_tokens: 0, completion_tokens: 0 } };
        };
        const big = "x".repeat(100_000);
        const messages = [{ role: "tool", tool_call_id: "orphan", content: "r" }, ...Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: big }))];
        const r = await ctx.state.compaction.compactors.codex.compact(ctx, null, { model: "codex:gpt-test", sessionId: "s", instructions: "", messages });
        expect(r.message.message_type).toBe("codex_compaction");
        const firstSize = JSON.stringify(sent[0]).length;
        expect(firstSize).toBeLessThan(272_000 * 3 * 0.8 + 200_000);
        expect(sent[0]![0].role).not.toBe("tool");
        expect(sent[1]!.length).toBeLessThan(sent[0]!.length);
    });
});
