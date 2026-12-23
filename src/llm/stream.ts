// Dispatcher — picks the wire-protocol implementation based on endpoint.api.
// Same return shape regardless of provider — callers don't care.
/**
 * Stream one agent model step through its configured provider with usage accounting.
 *
 * Dispatches by wire protocol, preserves normalized text/tool events and keeps
 * transport retries inside one logical accounting scope. Use from the agent
 * loop; provider adapters own the physical attempts and never persist prompts.
 * @param opts.agent Agent associated with the operation.
 * @param opts.signal Abort signal for cancelling the request.
 * @param opts.onEvent Callback invoked for each normalized stream event.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent associated with the operation. */ agent: types.agent.Agent;
        /** Abort signal for cancelling the operation. */ signal?: AbortSignal;
        /** Callback invoked for each streamed model event. */ onEvent?: (ev: any) => void },
) {
    const { agent } = opts;
    const invoke = async () => {
        const ep = await ctx.fns.llm.resolveEndpoint({ model: agent.model });
        const started = performance.now();
        const reasoning = await ctx.fns.llm.resolveReasoningEffort({ model: agent.model, effort: agent.reasoningEffort ?? "auto" });
        let firstEventMs: number | undefined;
        const onEvent = (ev: any) => {
            firstEventMs ??= Math.round((performance.now() - started) * 100) / 100;
            opts.onEvent?.(ev);
        };
        const attrs: Record<string, any> = {
            "llm.provider": ep.provider,
            "llm.model": ep.modelId,
            "agent.id": agent.id,
            "llm.reasoning_effort.requested": reasoning.requested,
            "llm.reasoning_effort.applied": reasoning.applied,
            "llm.reasoning_mode": reasoning.mode,
        };
        const request = async () => {
            const wireOpts = { ...opts, onEvent };
            let result: any;
            if (ep.api === "mock") result = await ctx.fns.llm.streamMock(wireOpts);
            else if (ep.api === "anthropic") result = await ctx.fns.llm.streamAnthropic(wireOpts);
            else if (ep.api === "cursor") result = await ctx.fns.llm.streamCursor(wireOpts);
            else if (ep.api === "harness") result = await ctx.fns.harness.turn(wireOpts);
            else if (ep.api === "interactions") result = await ctx.fns.llm.streamGoogleUltra(wireOpts);
            else if (ep.provider === "xai") result = await ctx.fns.llm.streamXai(wireOpts);
            else if (ep.api === "responses") result = await ctx.fns.llm.streamCodex(wireOpts);
            else result = await ctx.fns.llm.streamOpenAI(wireOpts);
            attrs["llm.ttft_ms"] = firstEventMs ?? null;
            attrs["llm.finish_reason"] = result?.finishReason ?? null;
            attrs["llm.prompt_tokens"] = result?.usage?.prompt_tokens ?? result?.usage?.input_tokens ?? null;
            attrs["llm.completion_tokens"] = result?.usage?.completion_tokens ?? result?.usage?.output_tokens ?? null;
            return result;
        };
        const telemetry: any = (ctx.fns.procs as any).telemetry;
        return await (typeof telemetry?.safeSpan === "function"
            ? telemetry.safeSpan({ name: "llm.request", attrs, fn: request })
            : request());
    };
    const accounting = (ctx.fns as any).llmUsage;
    return await (typeof accounting?.run === "function"
        ? ctx.fns.llmUsage.run({ operation: "stream", requestedModel: agent.model, agentId: agent.id, fn: invoke }) as Promise<Awaited<ReturnType<typeof invoke>>>
        : invoke());
}
