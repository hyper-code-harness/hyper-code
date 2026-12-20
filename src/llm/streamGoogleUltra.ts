// Interactions protocol ported from pi-mono (MIT, Earendil Inc., commit c0076e5), packages/ai/src/api/google-interactions.ts.
/**
 * Streams Google AI Ultra plan turns through the Gemini Interactions API
 *
 * POSTs the full transcript as steps to <base>/interactions:createPerUserQuota
 * (store:false, stream:true) with the plan's OAuth token, and folds the SSE
 * step events into text, thought summaries and tool calls. The thought
 * signature is kept on the first tool call (thoughtSignature + thoughtModel)
 * so the next request replays it.
 * @param opts.agent Agent whose model, transcript and tools are sent.
 * @param opts.signal Abort signal for cancelling the request.
 * @param opts.onEvent Callback receiving normalized stream deltas.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Agent whose model, transcript and tools are sent. */ agent: types.agent.Agent;
    /** Abort signal for cancelling the request. */ signal?: AbortSignal;
    /** Callback receiving normalized stream deltas. */ onEvent?: (ev: any) => void;
}): Promise<{ text: string; thinking: string; finishReason: string | null; usage: { prompt_tokens: number; completion_tokens: number }; toolCalls: { id: string; name: string; args: any }[] }> {
    const { agent } = opts;
    const ep = await ctx.fns.llm.resolveEndpoint({ model: agent.model });
    const remote = ep.provider === "hyper" && ep.upstream === "google-ultra" && ep.api === "interactions";
    if (!remote && ep.provider !== "google-ultra") throw new Error("streamGoogleUltra requires a google-ultra model route");
    const [token, cfg, reasoning, req] = await Promise.all([remote ? ep.apiKey : ctx.fns.llm.getGoogleUltraOAuthToken({ account: ep.account }), remote ? null : ctx.fns.llm.googleUltraConfig({}),
        ctx.fns.llm.resolveReasoningEffort({ model: agent.model, effort: agent.reasoningEffort ?? "auto" }), ctx.fns.agent.buildLlmRequest({ agent })]);
    const { system, steps } = ctx.fns.llm.toGoogleInteractionsSteps({ messages: [{ role: "system", content: req.system }, ...req.messages] as any, modelId: ep.modelId });
    const body: any = { model: ep.modelId, store: false, stream: true, input: steps, ...(system ? { system_instruction: system } : {}) };
    if (reasoning.applied !== "off") body.generation_config = { thinking_level: reasoning.applied, thinking_summaries: "auto" };
    const tools = ctx.fns.agent.wireTools({ agent, api: "responses" }).map((t: any) => ({ type: "function", name: t.name, description: t.description, parameters: t.parameters }));
    if (tools.length) body.tools = tools;
    const headerTimeoutMs = typeof (ctx.fns.llm as any)?.responseHeadersTimeoutMs === "function"
        ? await ctx.fns.llm.responseHeadersTimeoutMs({ agentId: agent.id, model: ep.modelId, provider: ep.provider })
        : undefined;
    const send = () => ctx.fns.llm.connectFetch({
        url: ep.url,
        ...(headerTimeoutMs !== undefined ? { ms: headerTimeoutMs } : {}),
        init: { method: "POST", signal: opts.signal, body: JSON.stringify(body),
            headers: { authorization: `Bearer ${token}`, accept: "text/event-stream", "content-type": "application/json", ...(cfg ? { "user-agent": cfg.userAgent } : {}) } },
    });
    const accounting = (ctx.fns as any).llmUsage;
    const res: Response = await (typeof accounting?.fetch === "function" ? ctx.fns.llmUsage.fetch({ provider: ep.provider, account: ep.account, model: ep.modelId, api: "openai", send }) : send());
    if (!res.ok) {
        const info = ctx.fns.llm.classifyError({ provider: ep.provider, account: ep.account, kind: ep.kind, status: res.status, body: await res.text(), headers: res.headers });
        if (info.kind === "auth") await ctx.fns.llm.accountAuthHealth({ action: "mark", provider: ep.provider, account: ep.account });
        const err: any = new Error(info.message); Object.assign(err, info); throw err;
    }
    await ctx.fns.llm.accountAuthHealth({ action: "clear", provider: ep.provider, account: ep.account });
    if (!res.body) throw new Error("google-ultra: empty response body");
    let text = "", thinking = "", signature = "", status: string | null = null;
    const usage: any = { prompt_tokens: 0, completion_tokens: 0 };
    const open = new Map<number, any>();
    const toolCalls: any[] = [];
    for await (const { data } of ctx.fns.llm.parseSSE({ body: res.body })) {
        if (!data || data === "[DONE]") continue;
        let ev: any; try { ev = JSON.parse(data); } catch { continue; }
        if (ev.event_type === "step.start") open.set(ev.index, { ...ev.step, args: "" });
        else if (ev.event_type === "step.delta") {
            const step = open.get(ev.index), d = ev.delta ?? {};
            if (!step) continue;
            if (d.type === "text" && step.type === "model_output" && d.text) { text += d.text; opts.onEvent?.({ type: "text_delta", delta: d.text }); }
            else if (d.type === "thought_summary" && step.type === "thought" && d.content?.text) { thinking += d.content.text; opts.onEvent?.({ type: "thinking_delta", delta: d.content.text }); }
            else if (d.type === "thought_signature" && step.type === "thought") step.signature = (step.signature ?? "") + (d.signature ?? "");
            else if (d.type === "arguments_delta" && step.type === "function_call" && d.arguments) { step.args += d.arguments; opts.onEvent?.({ type: "tool_args_delta", delta: d.arguments, id: step.id }); }
        } else if (ev.event_type === "step.stop") {
            const step = open.get(ev.index); open.delete(ev.index);
            if (step?.type === "thought" && step.signature) signature = step.signature;
            if (step?.type === "function_call") toolCalls.push({ id: step.id, name: step.name, args: step.args ? parseArgs(step.args) : (step.arguments ?? {}) });
        } else if (ev.event_type === "interaction.completed") {
            const u = ev.interaction?.usage ?? {};
            usage.prompt_tokens = (u.total_input_tokens ?? 0) - (u.total_cached_tokens ?? 0);
            usage.completion_tokens = (u.total_output_tokens ?? 0) + (u.total_thought_tokens ?? 0);
            usage.cache_read_tokens = u.total_cached_tokens ?? 0;
            status = String(ev.interaction?.status ?? "");
            break;
        } else if (ev.event_type === "error") {
            const info = ctx.fns.llm.classifyError({ provider: ep.provider, account: ep.account, kind: ep.kind, status: Number(ev.error?.code) || undefined, body: JSON.stringify(ev) });
            if (info.kind === "auth") await ctx.fns.llm.accountAuthHealth({ action: "mark", provider: ep.provider, account: ep.account });
            const err: any = new Error(info.message); Object.assign(err, info); throw err;
        }
    }
    // A stream that closes before interaction.completed is an interrupted turn, not a short answer.
    if (status === null) throw new Error("google-ultra: stream ended before interaction.completed");
    const finishReason = status === "completed" ? "stop" : status === "requires_action" ? "tool_calls" : status === "incomplete" ? "length" : null;
    if (!finishReason) throw new Error(`google-ultra: interaction ended with status ${status}`);
    if (signature && toolCalls[0]) Object.assign(toolCalls[0], { thoughtSignature: signature, thoughtModel: ep.modelId });
    return { text, thinking, finishReason, usage, toolCalls };
    function parseArgs(raw: string): any { try { return JSON.parse(raw); } catch { return { __unparsed: raw }; } }
}
