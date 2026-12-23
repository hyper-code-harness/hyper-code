import { Agent, JsonlLocalAgentStore, configureCursorSdk } from "@cursor/sdk";

/** Cursor's own tools left to the model. Shell, edits and subagents are not offered; "mcp" carries the Hyper tools. */
const OWN = ["read", "grep", "glob", "ls"] as const;

/**
 * Run one whole turn of Cursor's local agent through @cursor/sdk, with its own loop and its own reading tools.
 *
 * Cursor asks no permission per action, so the limit is the tool list itself; should any other tool still show up,
 * the turn is stopped with an error. Hyper tools run in Hyper through customTools.
 * @param opts Turn to run, see types.harness.Adapter.
 */
export default async function (ctx: Context, _session: Session | null, opts: Parameters<types.harness.Adapter>[0]): ReturnType<types.harness.Adapter> {
    const { signal } = opts;
    const { apiKey } = await ctx.fns.llm.resolveEndpoint({ model: `cursor:${opts.model}` });
    if (!apiKey) throw new Error("cursor: no API key — set llm.cursorApiKey");
    const storeDir = `${ctx.env.HOME}/.hyper/state/cursor-agents`;
    await ctx.fns.files.mkdir({ path: storeDir }).catch(() => null);
    configureCursorSdk({ local: { store: new JsonlLocalAgentStore(storeDir) } });

    let writes: Promise<unknown> = Promise.resolve();
    let writeError: unknown;
    const emit = (event: types.harness.AgentEvent) => { writes = writes.then(() => opts.emit(event)).catch(e => { writeError ??= e; }); };

    let calls = 0;
    const customTools = Object.fromEntries(opts.tools.map(t => [t.name, {
        description: t.description,
        inputSchema: t.input_schema,
        execute: async (args: any, context?: { toolCallId?: string }) => {
            const id = `${context?.toolCallId ?? "hyper"}_${++calls}`;
            emit({ type: "action", id, name: t.name, args: args ?? {} });
            const r = await Promise.resolve().then(() => { signal.throwIfAborted(); return t.call(args ?? {}); })
                .catch(e => ({ output: String(e?.message ?? e), isError: true }));
            emit({ type: "result", id, output: r.output, isError: r.isError });
            return r.isError ? `ERROR: ${r.output}` : r.output;
        },
    }]));

    const options = { apiKey, model: { id: opts.model }, mode: "agent" as const, tools: [...OWN, "mcp"] as any, local: { cwd: opts.workspace, customTools } as any };
    signal.throwIfAborted();
    const agent = opts.sessionId
        ? await Agent.resume(opts.sessionId, options).catch(e => {
            throw /AgentNotFound|UnknownAgent/.test(`${e?.name} ${e?.constructor?.name}`) ? Object.assign(e, { sessionMissing: true }) : e;
        })
        : await Agent.create({ ...options, name: "hyper" });
    let run: Awaited<ReturnType<typeof agent.send>> | null = null;
    const cancel = () => { void run?.cancel().catch(() => undefined); };
    signal.addEventListener("abort", cancel, { once: true });
    try {
        signal.throwIfAborted();
        await opts.onSession(agent.agentId);
        run = await agent.send(opts.images?.length ? { text: opts.prompt, images: opts.images } : opts.prompt);
        if (signal.aborted) cancel();
        let text = "";
        let forbidden = "";
        const started = new Set<string>();
        for await (const msg of run.stream() as AsyncIterable<any>) {
            if (msg.type === "assistant") {
                for (const b of msg.message?.content ?? []) if (b?.type === "text" && b.text) { text += b.text; emit({ type: "text", delta: b.text }); }
            } else if (msg.type === "thinking" && msg.text) emit({ type: "thinking", delta: msg.text });
            else if (msg.type === "tool_call" && msg.name !== "mcp") { // Hyper tools report themselves above
                const id = String(msg.call_id);
                if (!started.has(id)) { started.add(id); emit({ type: "action", id, name: String(msg.name), args: msg.args && typeof msg.args === "object" ? msg.args : {} }); }
                if (!(OWN as readonly string[]).includes(msg.name)) { forbidden ||= String(msg.name); cancel(); }
                if (msg.status !== "running") emit({ type: "result", id, output: typeof msg.result === "string" ? msg.result : JSON.stringify(msg.result ?? null), isError: msg.status === "error" });
            }
        }
        const result = await run.wait();
        await writes;
        signal.throwIfAborted();
        if (writeError) throw writeError;
        if (forbidden) throw new Error(`cursor used "${forbidden}", which was not offered; the turn was stopped`);
        if (result.status !== "finished") throw new Error(`cursor: ${result.error?.message ?? `run ${result.status}`}`);
        const u = result.usage;
        return { text: text.trim() ? text : String(result.result ?? ""), usage: u ? { input: u.inputTokens ?? 0, output: u.outputTokens ?? 0, cacheRead: u.cacheReadTokens ?? 0 } : null };
    } finally {
        signal.removeEventListener("abort", cancel);
        if (run?.status === "running") await run.cancel().catch(() => undefined);
        await writes;
        agent.close(); // the session stays in the store for the next turn
    }
}
