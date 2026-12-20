import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

describe("llm.responseHeadersTimeoutMs", () => {
    test("resolves agent > provider > global DB > env > default (45000)", async () => {
        const ctx = await mkTestCtx();

        const declared = (await ctx.fns.settings.declared({})).find(
            (i: any) => i.module === "llm" && i.key === "responseHeadersTimeoutMs",
        );
        expect(declared?.currentValue).toBe(45_000);
        expect(declared?.source).toBe("default");

        expect(await ctx.fns.llm.responseHeadersTimeoutMs({ agentId: "a1", provider: "lmstudio" })).toBe(45_000);

        ctx.env.LLM_RESPONSE_HEADERS_TIMEOUT_MS = "90000";
        expect(await ctx.fns.llm.responseHeadersTimeoutMs({ agentId: "a1", provider: "lmstudio" })).toBe(90_000);

        await ctx.fns.settings.set({ module: "llm", scopeType: "global", key: "responseHeadersTimeoutMs", value: 120_000 });
        expect(await ctx.fns.llm.responseHeadersTimeoutMs({ agentId: "a1", provider: "lmstudio" })).toBe(120_000);

        await ctx.fns.settings.set({ module: "llm", scopeType: "provider", scopeId: "lmstudio", key: "responseHeadersTimeoutMs", value: 150_000 });
        expect(await ctx.fns.llm.responseHeadersTimeoutMs({ agentId: "a1", provider: "lmstudio" })).toBe(150_000);
        expect(await ctx.fns.llm.responseHeadersTimeoutMs({ agentId: "a1", provider: "openai" })).toBe(120_000);

        await ctx.fns.settings.set({ module: "llm", scopeType: "model", scopeId: "slow-model", key: "responseHeadersTimeoutMs", value: 165_000 });
        expect(await ctx.fns.llm.responseHeadersTimeoutMs({ agentId: "a1", model: "slow-model", provider: "lmstudio" })).toBe(165_000);
        expect(await ctx.fns.llm.responseHeadersTimeoutMs({ agentId: "a1", model: "lmstudio:slow-model", provider: "lmstudio" })).toBe(165_000);
        expect(await ctx.fns.llm.responseHeadersTimeoutMs({ agentId: "a1", model: "other-model", provider: "lmstudio" })).toBe(150_000);

        await ctx.fns.settings.set({ module: "llm", scopeType: "agent", scopeId: "a1", key: "responseHeadersTimeoutMs", value: 180_000 });
        expect(await ctx.fns.llm.responseHeadersTimeoutMs({ agentId: "a1", model: "slow-model", provider: "lmstudio" })).toBe(180_000);
        expect(await ctx.fns.llm.responseHeadersTimeoutMs({ agentId: "a2", model: "slow-model", provider: "lmstudio" })).toBe(165_000);
        expect(await ctx.fns.llm.responseHeadersTimeoutMs({ agentId: "a2", provider: "lmstudio" })).toBe(150_000);
    });

    test("every level is clamped to 1 s … 1 h, so a mistyped value cannot break every request", async () => {
        const ctx = await mkTestCtx();
        ctx.env.LLM_RESPONSE_HEADERS_TIMEOUT_MS = "10";
        expect(await ctx.fns.llm.responseHeadersTimeoutMs({})).toBe(1_000);
        await ctx.fns.settings.set({ module: "llm", scopeType: "provider", scopeId: "openai", key: "responseHeadersTimeoutMs", value: 36_000_000 });
        expect(await ctx.fns.llm.responseHeadersTimeoutMs({ provider: "openai" })).toBe(3_600_000);
        await ctx.fns.settings.set({ module: "llm", scopeType: "model", scopeId: "m", key: "responseHeadersTimeoutMs", value: 5 });
        expect(await ctx.fns.llm.responseHeadersTimeoutMs({ model: "m", provider: "openai" })).toBe(1_000);
        expect(await ctx.fns.llm.responseHeadersTimeoutMs({ fallback: 1 })).toBe(1_000);
    });

    test("streamOpenAI honors per-agent and provider responseHeadersTimeoutMs against a slow loopback SSE endpoint", async () => {
        const ctx = await mkTestCtx();
        let abortedOnServer = false;
        let headerDelayMs = 150;
        let bodyChunkDelayMs = 250;

        const server = Bun.serve({
            port: 0,
            idleTimeout: 0,
            fetch: async (req) => {
                req.signal.addEventListener("abort", () => { abortedOnServer = true; });
                await Bun.sleep(headerDelayMs);
                if (req.signal.aborted) return new Response("aborted", { status: 499 });
                const enc = new TextEncoder();
                return new Response(new ReadableStream({
                    async start(c) {
                        c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "hello " } }] })}\n\n`));
                        await Bun.sleep(bodyChunkDelayMs);
                        c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "world" }, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 2 } })}\n\n`));
                        c.enqueue(enc.encode("data: [DONE]\n\n"));
                        c.close();
                    },
                }), { headers: { "content-type": "text/event-stream" } });
            },
        });

        try {
            await ctx.fns.settings.set({
                module: "llm",
                scopeType: "global",
                key: "lmstudioBaseUrl",
                value: `http://127.0.0.1:${server.port}`,
            });

            const agent = await ctx.fns.agent.start({ model: "lmstudio:slow-model", systemPrompt: "Be concise." });
            agent.messages.push({ role: "user", content: "ping" });
            // Sub-second deadlines are below the 1 s clamp, so the resolver is stubbed here; its own levels and
            // clamping are covered above. What this test proves is the wiring: streamOpenAI asks with the agent,
            // the model and the provider, and the answer becomes the header deadline.
            let deadlineMs = 50;
            const asked: any[] = [];
            ctx.state.registry.llm.responseHeadersTimeoutMs = async (_c: any, _s: any, o: any) => { asked.push(o); return deadlineMs; };

            // 1. A header deadline below the server's 150 ms delay fails with a diagnostic and aborts the server request.
            const err = await ctx.fns.llm.streamOpenAI({ agent }).catch((e: any) => e);
            expect(err).toBeInstanceOf(Error);
            expect(err.message).toContain("no response from provider in 0.05s");
            expect(err.message).toContain("response headers timed out");
            expect(err.message).toContain("llm.responseHeadersTimeoutMs");
            for (let i = 0; i < 20 && !abortedOnServer; i++) await Bun.sleep(25);
            expect(abortedOnServer).toBe(true);
            expect(asked[0]).toMatchObject({ agentId: agent.id, model: "slow-model", provider: "lmstudio" });

            // 2. Raising per-agent header timeout above 150ms succeeds AND lets a slow SSE body (> header timeout) finish.
            abortedOnServer = false;
            headerDelayMs = 120;
            bodyChunkDelayMs = 350;
            deadlineMs = 250;
            const deltas: string[] = [];
            const res = await ctx.fns.llm.streamOpenAI({
                agent,
                onEvent: (ev: any) => { if (ev.type === "text_delta") deltas.push(ev.delta); },
            });
            expect(res.text).toBe("hello world");
            expect(deltas).toEqual(["hello ", "world"]);
            expect(res.finishReason).toBe("stop");
            expect(abortedOnServer).toBe(false);

            // 3. A shorter deadline again fails, at the new value.
            deadlineMs = 40;
            headerDelayMs = 140;
            await expect(ctx.fns.llm.streamOpenAI({ agent })).rejects.toThrow("no response from provider in 0.04s");
        } finally {
            server.stop(true);
        }
    });

    test("sibling streamers forward resolved responseHeadersTimeoutMs to connectFetch / fetchClaude", async () => {
        const ctx = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "anthropic:claude-sonnet-4-5", systemPrompt: "hi" });
        agent.messages.push({ role: "user", content: "ping" });
        await ctx.fns.settings.set({
            module: "llm",
            scopeType: "agent",
            scopeId: agent.id,
            key: "responseHeadersTimeoutMs",
            value: 180_000,
        });

        let seenAnthropicConnectMs: number | undefined;
        ctx.state.registry.llm.fetchClaude = async (_c: any, _s: any, o: any) => {
            seenAnthropicConnectMs = o.connectMs;
            return {
                response: new Response(
                    `event: message_delta\ndata: ${JSON.stringify({ delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } })}\n\n`,
                    { headers: { "content-type": "text/event-stream" } },
                ),
                provider: o.provider,
                account: o.account ?? "default",
                pooled: false,
            };
        };
        await ctx.fns.llm.streamAnthropic({ agent });
        expect(seenAnthropicConnectMs).toBe(180_000);

        let seenCodexMs: number | undefined;
        const codexAgent = await ctx.fns.agent.start({ model: "openai:gpt-6", systemPrompt: "hi" });
        codexAgent.messages.push({ role: "user", content: "ping" });
        await ctx.fns.settings.set({
            module: "llm",
            scopeType: "provider",
            scopeId: "openai",
            key: "responseHeadersTimeoutMs",
            value: 135_000,
        });
        ctx.state.registry.llm.resolveEndpoint = async () => ({
            url: "https://api.openai.com/v1/responses",
            apiKey: "test-key",
            modelId: "gpt-6",
            provider: "openai",
            account: "default",
            kind: "api",
            api: "responses",
        });
        ctx.state.registry.llm.connectFetch = async (_c: any, _s: any, o: any) => {
            seenCodexMs = o.ms;
            return new Response(
                `data: ${JSON.stringify({ type: "response.completed", response: { status: "completed", usage: { input_tokens: 1, output_tokens: 1 } } })}\n\n`,
                { headers: { "content-type": "text/event-stream" } },
            );
        };
        await ctx.fns.llm.streamCodex({ agent: codexAgent });
        expect(seenCodexMs).toBe(135_000);
    });
});
