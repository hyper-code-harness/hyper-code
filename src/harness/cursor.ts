import { Agent, JsonlLocalAgentStore, configureCursorSdk } from "@cursor/sdk";

/**
 * Run one whole turn of Cursor's local agent through @cursor/sdk, with its own loop and the tools of Hyper.
 *
 * Cursor's own tools are off: it asks no permission per action, and Hyper's tools do the same work with the chat's
 * rights. They run in Hyper through customTools; should any other tool still show up, the turn is stopped with an error.
 * @param opts Turn to run, see types.harness.Adapter.
 */
export default async function (ctx: Context, _session: Session | null, opts: Parameters<types.harness.Adapter>[0]): ReturnType<types.harness.Adapter> {
    const { signal } = opts;
    const { apiKey } = await ctx.fns.llm.resolveEndpoint({ model: `cursor/${opts.account}:${opts.model}` });
    if (!apiKey) throw new Error("cursor: no API key — set llm.cursorApiKey");
    const storeDir = `${ctx.env.HOME}/.hyper/state/cursor-agents`;
    await ctx.fns.files.mkdir({ path: storeDir }).catch(() => null);
    // The SDK walks its folder for rules and ignore files, minutes in a home directory. Hyper's tools know the real one.
    const cwd = `${ctx.env.HOME}/.hyper/state/cursor-workspace`;
    await ctx.fns.files.mkdir({ path: cwd }).catch(() => null);
    configureCursorSdk({ local: { store: new JsonlLocalAgentStore(storeDir) } });

    let writes: Promise<unknown> = Promise.resolve();
    let writeError: unknown;
    const emit = (event: types.harness.AgentEvent) => {
        const written = writes.then(() => opts.emit(event)).catch(e => { writeError ??= e; });
        writes = written;
        return written;
    };
    const inFlight = new Set<Promise<unknown>>();

    let calls = 0;
    const customTools = Object.fromEntries(opts.tools.map(t => [t.name, {
        description: t.description,
        inputSchema: t.input_schema,
        execute: async (args: any) => {
            const id = String(++calls); // the id of the SDK has a line break in it, which other providers refuse in history
            emit({ type: "action", id, name: t.name, args: args ?? {} });
            const done = (async () => {
                const r: Awaited<ReturnType<typeof t.call>> = await Promise.resolve().then(() => { signal.throwIfAborted(); return t.call(args ?? {}); })
                    .catch(e => ({ output: String(e?.message ?? e), isError: true }));
                // The model gets what the chat keeps: a long output is shortened there.
                const text = String(await emit({ type: "result", id, output: r.output, isError: r.isError, inlineLimit: r.inlineLimit }) ?? r.output);
                const more = (r.content ?? []).flatMap((p): Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> => p.type === "text" ? [{ type: "text" as const, text: p.text }] : p.type === "image" ? [{ type: "image" as const, data: p.data, mimeType: p.mimeType }] : []);
                return { content: [{ type: "text" as const, text }, ...more], isError: r.isError };
            })();
            inFlight.add(done);
            try { return await done; } finally { inFlight.delete(done); }
        },
    }]));

    const options = { apiKey, model: { id: opts.model }, mode: "agent" as const, tools: ["mcp"] as any, local: { cwd, customTools } as any };
    signal.throwIfAborted();
    const agent = opts.sessionId
        ? await Agent.resume(opts.sessionId, options).catch(e => {
            throw /AgentNotFound|UnknownAgent/.test(`${e?.name} ${e?.constructor?.name}`) ? Object.assign(e, { sessionMissing: true }) : e;
        })
        : await Agent.create({ ...options, name: "hyper" });
    let run: Awaited<ReturnType<typeof agent.send>> | null = null;
    const startedAt = Date.now();
    let usage: any;
    let status: "success" | "error" = "error";
    const cancel = () => { void run?.cancel().catch(() => undefined); };
    signal.addEventListener("abort", cancel, { once: true });
    try {
        signal.throwIfAborted();
        await opts.onSession(agent.agentId);
        run = await agent.send(opts.images?.length ? { text: opts.prompt, images: opts.images } : opts.prompt);
        if (signal.aborted) cancel();
        let text = "";
        let forbidden = "";
        for await (const msg of run.stream() as AsyncIterable<any>) {
            if (msg.type === "assistant") {
                for (const b of msg.message?.content ?? []) if (b?.type === "text" && b.text) { text += b.text; emit({ type: "text", delta: b.text }); }
            } else if (msg.type === "thinking" && msg.text) emit({ type: "thinking", delta: msg.text });
            else if (msg.type === "tool_call" && msg.name !== "mcp") { // Hyper tools report themselves above
                forbidden ||= String(msg.name);
                cancel();
            } else if (msg.type === "usage" && msg.usage) { // per step; the total of the run replaces it below
                usage ??= {};
                for (const k of ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens"]) if (msg.usage[k] != null) usage[k] = (usage[k] ?? 0) + msg.usage[k];
            }
        }
        const result = await run.wait();
        usage = result.usage ?? usage;
        await writes;
        signal.throwIfAborted();
        if (writeError) throw writeError;
        if (forbidden) throw new Error(`cursor used "${forbidden}", which was not offered; the turn was stopped`);
        if (result.status !== "finished") throw new Error(`cursor: ${result.error?.message ?? `run ${result.status}`}`);
        status = "success";
        const u = usage;
        return { text: text.trim() ? text : String(result.result ?? ""), usage: u ? { input: u.inputTokens ?? 0, output: u.outputTokens ?? 0, cacheRead: u.cacheReadTokens ?? 0 } : null };
    } finally {
        signal.removeEventListener("abort", cancel);
        if (run?.status === "running") await run.cancel().catch(() => undefined);
        await Promise.allSettled([...inFlight]);
        await writes;
        if (run) await ctx.fns.llmUsage.recordResult({ provider: "cursor", account: opts.account, model: opts.model, api: "sdk", startedAt, status: signal.aborted ? "cancelled" : status,
            usage: usage && { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, cacheReadTokens: usage.cacheReadTokens, cacheWriteTokens: usage.cacheWriteTokens } })
            .catch(() => console.warn("[llmUsage] SDK accounting unavailable"));
        await agent[Symbol.asyncDispose]().catch(() => agent.close()); // the session stays in the store for the next turn
    }
}
