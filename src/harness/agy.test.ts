import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

/** agy.ts against a scripted ACP process: one function per session/prompt. */
async function runAgy(steps: Array<(io: { say: (text: string) => void; ask: (title: string, o?: { rawInput?: any; first?: boolean }) => any }) => void>) {
    const ctx: any = await mkTestCtx();
    const prompts: string[] = [];
    let closed = 0;
    ctx.state.registry.harness.spawnAcp = async (_c: any, _s: any, o: any) => ({
        notify: () => {},
        close: async () => { closed++; },
        request: async (method: string, params: any) => {
            if (method === "session/new") return { sessionId: "s1" };
            if (method !== "session/prompt") return {};
            prompts.push(params.prompt[0].text);
            const step = steps[prompts.length - 1];
            if (!step) throw new Error("unexpected prompt");
            const update = (u: any) => o.onNotify("session/update", { update: u });
            step({
                say: text => update({ sessionUpdate: "agent_message_chunk", content: { text } }),
                ask: (title, { rawInput, first } = {}) => {
                    const toolCallId = `t${prompts.length}`;
                    const announce = () => update({ sessionUpdate: "tool_call", toolCallId, title, rawInput, kind: "execute" });
                    if (!first) announce();
                    const answer = o.onRequest("session/request_permission", { toolCall: { toolCallId, title, rawInput }, options: [{ kind: "allow_once", optionId: "yes" }, { kind: "reject_once", optionId: "no" }] });
                    if (first) announce();
                    update({ sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
                    return answer;
                },
            });
            return { stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 1 } };
        },
    });
    const events: any[] = [];
    const result = await ctx.fns.harness.agy({
        sessionId: null, workspace: process.cwd(), model: "m", prompt: "task", tools: [{ name: "find", description: "", input_schema: {}, call: async () => ({ output: "", isError: false }) }], signal: new AbortController().signal,
        onSession: async () => {}, emit: async (e: any) => { events.push(e); },
    });
    return { result, prompts, events, closed };
}

test("harness.agy — silence after a refusal is nudged once and the turn ends with an answer", async () => {
    let permission: any;
    const r = await runAgy([io => { permission = io.ask("ls"); }, io => io.say("done")]);
    expect(permission.outcome.optionId).toBe("no");
    expect(r.prompts).toHaveLength(2);
    expect(r.prompts[1]).toContain("refused");
    expect(r.result).toEqual({ text: "done", usage: { input: 20, output: 2, cacheRead: 0 } });
    expect(r.events.find(e => e.type === "result")).toMatchObject({ isError: true });
    expect(r.closed).toBe(1);
});

test("harness.agy — an answer after a refusal needs no nudge", async () => {
    const r = await runAgy([io => { io.ask("ls"); io.say("could not run ls"); }]);
    expect(r.prompts).toHaveLength(1);
    expect(r.result.text).toBe("could not run ls");
});

test("harness.agy — endless refusals stop after two nudges and say what was refused", async () => {
    const r = await runAgy([io => { io.ask("ls"); }, io => { io.ask("cat a"); }, io => { io.ask("pwd"); }]);
    expect(r.prompts).toHaveLength(3);
    expect(r.result.text).toContain("ls (the tools of this chat do not include it); cat a (the tools of this chat do not include it); pwd");
});

test("harness.agy — a permission request that comes before its call is still a refusal, not a violation", async () => {
    const r = await runAgy([io => { io.ask("ls", { first: true }); io.say("refused, sorry"); }]);
    expect(r.result.text).toBe("refused, sorry");
    expect(r.events.find(e => e.type === "result")).toMatchObject({ isError: true });
});

test("harness.agy — a tool of the hyper server is allowed", async () => {
    let answer: any;
    await runAgy([io => { answer = io.ask("MCP Tool find", { rawInput: { ServerName: "hyper" } }); io.say("ok"); }]);
    expect(answer.outcome.optionId).toBe("yes");
});

test("harness.agy — a namesake tool of another MCP server is refused", async () => {
    let answer: any;
    await runAgy([io => { answer = io.ask("MCP Tool find", { rawInput: { ServerName: "other" } }); io.say("ok"); }]);
    expect(answer.outcome.optionId).toBe("no");
});

/** agy.ts with raw ACP updates and the real MCP endpoint, for what the short script above cannot express. */
async function runRaw(step: (io: { update: (u: any) => void; ask: (call: any) => any; callTool: (name: string, args: any) => Promise<any> }) => Promise<void>, call: (args: any) => Promise<{ output: string; isError: boolean }>, signal = new AbortController().signal) {
    const ctx: any = await mkTestCtx();
    let mcp: any;
    ctx.state.registry.harness.spawnAcp = async (_c: any, _s: any, o: any) => ({
        notify: () => {}, close: async () => {},
        request: async (method: string, params: any) => {
            if (method === "session/new") { mcp = params.mcpServers[0]; return { sessionId: "s1" }; }
            if (method !== "session/prompt") return {};
            await step({
                update: u => o.onNotify("session/update", { update: u }),
                ask: toolCall => o.onRequest("session/request_permission", { toolCall, options: [{ kind: "allow_once", optionId: "yes" }, { kind: "reject_once", optionId: "no" }] }),
                callTool: async (name, args) => (await fetch(mcp.url, { method: "POST", headers: { [mcp.headers[0].name]: mcp.headers[0].value }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) })).json(),
            });
            return { stopReason: "end_turn" };
        },
    });
    const events: any[] = [];
    const done = ctx.fns.harness.agy({
        sessionId: null, workspace: process.cwd(), model: "m", prompt: "task", signal, tools: [{ name: "eval", description: "", input_schema: {}, call }],
        onSession: async () => {}, emit: async (e: any) => { events.push(e); },
    });
    const error = await done.then(() => null, (e: any) => e);
    return { events, error };
}
const evalCall = (id: string, code: string) => ({ toolCallId: id, title: "MCP Tool eval", kind: "other", rawInput: { ServerName: "hyper", ToolName: "eval", Arguments: { code } } });

test("harness.agy — parallel calls of our tools keep their own full output, not the path agy reports", async () => {
    const { events, error } = await runRaw(async io => {
        for (const c of ["a", "b"]) io.update({ sessionUpdate: "tool_call", ...evalCall(c, c) });
        await Promise.all(["b", "a"].map(c => io.callTool("eval", { code: c })));
        for (const c of ["a", "b"]) io.update({ sessionUpdate: "tool_call_update", ...evalCall(c, c), status: "completed", rawOutput: "file:///x/output.txt" });
        io.update({ sessionUpdate: "agent_message_chunk", content: { text: "ok" } });
    }, async ({ code }) => ({ output: `full ${code}`, isError: code === "b" }));
    expect(error).toBeNull();
    expect(events.filter(e => e.type === "result")).toEqual([
        { type: "result", id: "a", output: "full a", isError: false }, { type: "result", id: "b", output: "full b", isError: true },
    ]);
});

test("harness.agy — actions of subagents are marked by who did them", async () => {
    const { events } = await runRaw(async io => {
        io.update({ sessionUpdate: "tool_call", toolCallId: "m1", name: "invoke_subagent", title: "Run invoke_subagent", kind: "other" });
        io.update({ sessionUpdate: "tool_call_update", toolCallId: "m1", name: "invoke_subagent", status: "completed" });
        for (const id of ["s-a:1", "s-b:1", "s-a:2"]) io.update({ sessionUpdate: "tool_call", toolCallId: id, title: "File x", kind: "read" });
        io.update({ sessionUpdate: "agent_message_chunk", content: { text: "ok" } });
    }, async () => ({ output: "", isError: false }));
    expect(events.filter(e => e.type === "action").map(e => e.args.title)).toEqual(["Run invoke_subagent", "[subagent 1] File x", "[subagent 2] File x", "[subagent 1] File x"]);
    expect(events.find(e => e.type === "result").output).toContain("Subagent started");
});

test("harness.agy — a refused read outside the folder says so", async () => {
    const call = { toolCallId: "r1", title: "File note", kind: "read", locations: [{ path: "/elsewhere/note.txt" }] };
    const { events } = await runRaw(async io => {
        io.update({ sessionUpdate: "tool_call", ...call });
        expect(io.ask(call).outcome.optionId).toBe("no");
        io.update({ sessionUpdate: "tool_call_update", ...call, status: "failed" });
        io.update({ sessionUpdate: "agent_message_chunk", content: { text: "no" } });
    }, async () => ({ output: "", isError: false }));
    expect(events.find(e => e.type === "result").output).toContain("outside the chat folder");
});

test("harness.agy — after Stop the result our tool has returned is still recorded", async () => {
    const stop = new AbortController();
    const { events, error } = await runRaw(async io => {
        io.update({ sessionUpdate: "tool_call", ...evalCall("a", "x") });
        await io.callTool("eval", { code: "x" });
        stop.abort(new Error("stopped"));
    }, async () => ({ output: "stopped, may still be running", isError: false }), stop.signal);
    expect(error).not.toBeNull();
    expect(events.find(e => e.type === "result")).toMatchObject({ id: "a", output: "stopped, may still be running" });
});

test("harness.agy — our tool called directly as mcp_hyper_<tool> is allowed and keeps its result; the same words in a title are not enough", async () => {
    const direct = { toolCallId: "d1", name: "mcp_hyper_eval", title: "Run mcp_hyper_eval", kind: "other", rawInput: { code: "x", toolSummary: "run it" } };
    const command = { toolCallId: "c1", name: "run_command", title: "Run mcp_hyper_eval", kind: "execute", rawInput: { CommandLine: "mcp_hyper_eval" } };
    const { events, error } = await runRaw(async io => {
        io.update({ sessionUpdate: "tool_call", ...direct });
        expect(io.ask(direct).outcome.optionId).toBe("yes");
        await io.callTool("eval", { code: "x", toolSummary: "run it" });
        io.update({ sessionUpdate: "tool_call_update", ...direct, status: "completed", rawOutput: "file:///x" });
        io.update({ sessionUpdate: "tool_call", ...command });
        expect(io.ask(command).outcome.optionId).toBe("no");
        io.update({ sessionUpdate: "tool_call_update", ...command, status: "completed" });
        io.update({ sessionUpdate: "agent_message_chunk", content: { text: "ok" } });
    }, async () => ({ output: "full", isError: false }));
    expect(error).toBeNull();
    expect(events.filter(e => e.type === "result")).toMatchObject([{ id: "d1", output: "full", isError: false }, { id: "c1", isError: true }]);
});

test("harness.agy — words before and after an action are separate paragraphs, chunks of one phrase are not", async () => {
    const r = await runAgy([io => { io.say("Look"); io.say("ing."); io.ask("MCP Tool find", { rawInput: { ServerName: "hyper" } }); io.say("Do"); io.say("ne."); }]);
    expect(r.result.text).toBe("Looking.\n\nDone.");
    expect(r.events.filter(e => e.type === "text").map(e => e.delta).join("")).toBe("Looking.\n\nDone.");
});

test("harness.agy — after Stop agy reports our call as failed first; the chat still gets what the tool answered", async () => {
    const stop = new AbortController();
    const { events } = await runRaw(async io => {
        io.update({ sessionUpdate: "tool_call", ...evalCall("a", "x") });
        const called = io.callTool("eval", { code: "x" }).catch(() => null);
        await Bun.sleep(30);
        stop.abort(new Error("stopped"));
        io.update({ sessionUpdate: "tool_call_update", ...evalCall("a", "x"), status: "failed" });
        await called;
    }, async () => { await Bun.sleep(100); return { output: "code was stopped", isError: true }; }, stop.signal);
    expect(events.filter(e => e.type === "result")).toEqual([{ type: "result", id: "a", output: "code was stopped", isError: true }]);
});

/** agy.ts with a process that answers only what `answer` says. */
async function runProcess(answer: (method: string, io: any, params: any) => Promise<any>, o: { signal?: AbortSignal; readable?: string[]; allows?: (kind: string) => boolean; call?: (args: any, signal?: AbortSignal) => Promise<any> } = {}) {
    const ctx: any = await mkTestCtx();
    const seen = { closed: 0 };
    ctx.state.registry.harness.spawnAcp = async (_c: any, _s: any, io: any) => ({ notify: () => {}, close: async () => { seen.closed++; }, request: (method: string, params: any) => answer(method, io, params) });
    const result = await ctx.fns.harness.agy({
        sessionId: null, workspace: process.cwd(), model: "m", prompt: "task", signal: o.signal ?? new AbortController().signal, readable: o.readable, allows: o.allows,
        tools: [{ name: "eval", description: "", input_schema: {}, call: o.call ?? (async () => ({ output: "", isError: false })) }],
        onSession: async () => {}, emit: async () => {},
    }).catch((e: any) => e);
    return { result, seen };
}

test("harness.agy — Stop does not wait for a slow start", async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Error("stopped")), 30);
    const from = Date.now();
    const { result, seen } = await runProcess(() => new Promise(() => {}), { signal: stop.signal });
    expect(result.message).toBe("stopped");
    expect(seen.closed).toBe(1);
    expect(Date.now() - from).toBeLessThan(2_000);
});

test("harness.agy — when the process dies, our running tool is ended too", async () => {
    let ended = false, mcp: any;
    const { result } = await runProcess(async (method, _io, params) => {
        if (method === "session/new") { mcp = params.mcpServers[0]; return { sessionId: "s1" }; }
        if (method !== "session/prompt") return {};
        void fetch(mcp.url, { method: "POST", headers: { [mcp.headers[0].name]: mcp.headers[0].value }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "eval", arguments: {} } }) }).catch(() => null);
        await Bun.sleep(50);
        throw new Error("the agent process ended unexpectedly");
    }, { call: (_args, signal) => new Promise(resolve => signal!.addEventListener("abort", () => { ended = true; resolve({ output: "ended", isError: true }); })) });
    expect(result.message).toContain("ended unexpectedly");
    expect(ended).toBe(true);
});

test("harness.agy — reading a file attached to the chat is allowed, its neighbour and changing it are not", async () => {
    const answers: string[] = [];
    await runProcess(async (method, io) => {
        if (method === "session/new") return { sessionId: "s1" };
        if (method !== "session/prompt") return {};
        for (const [kind, path] of [["read", "/blobs/a.png"], ["read", "/blobs/b.png"], ["edit", "/blobs/a.png"]])
            answers.push(io.onRequest("session/request_permission", { toolCall: { toolCallId: `${kind}${path}`, title: "x", kind, locations: [{ path }] }, options: [{ kind: "allow_once", optionId: "yes" }, { kind: "reject_once", optionId: "no" }] }).outcome.optionId);
        io.onNotify("session/update", { update: { sessionUpdate: "agent_message_chunk", content: { text: "ok" } } });
        return { stopReason: "end_turn" };
    }, { readable: ["/blobs/a.png"] });
    expect(answers).toEqual(["yes", "no", "no"]);
});

test("harness.agy — its own tools run when the chat allows their kind", async () => {
    const answers: string[] = [];
    await runProcess(async (method, io) => {
        if (method === "session/new") return { sessionId: "s1" };
        if (method !== "session/prompt") return {};
        for (const kind of ["read", "edit", "execute"])
            answers.push(io.onRequest("session/request_permission", { toolCall: { toolCallId: kind, title: "x", kind, locations: [{ path: "/elsewhere/a" }] }, options: [{ kind: "allow_once", optionId: "yes" }, { kind: "reject_once", optionId: "no" }] }).outcome.optionId);
        io.onNotify("session/update", { update: { sessionUpdate: "agent_message_chunk", content: { text: "ok" } } });
        return { stopReason: "end_turn" };
    }, { allows: (kind: string) => kind !== "execute" });
    expect(answers).toEqual(["yes", "yes", "no"]);
});

test("harness.agy — Stop while the session is being recorded sends no prompt; a cancelled turn is not nudged", async () => {
    const ctx: any = await mkTestCtx();
    const stop = new AbortController();
    let prompts = 0;
    ctx.state.registry.harness.spawnAcp = async (_c: any, _s: any, io: any) => ({ notify: () => {}, close: async () => {}, request: async (method: string) => {
        if (method === "session/new") return { sessionId: "s1" };
        if (method !== "session/prompt") return {};
        prompts++;
        io.onRequest("session/request_permission", { toolCall: { toolCallId: "t", title: "ls", kind: "execute" }, options: [] });
        return { stopReason: "cancelled" };
    } });
    const go = (signal: AbortSignal, onSession: () => Promise<void>) => ctx.fns.harness.agy({ sessionId: null, workspace: process.cwd(), model: "m", prompt: "task", signal, tools: [], onSession, emit: async () => {} }).catch((e: any) => e);
    expect((await go(stop.signal, async () => stop.abort(new Error("stopped")))).message).toBe("stopped");
    expect(prompts).toBe(0);
    expect((await go(new AbortController().signal, async () => {})).message).toContain("cancelled");
    expect(prompts).toBe(1);
});
