import { afterEach, expect, spyOn, test } from "bun:test";
import { Agent } from "@cursor/sdk";
import cursor from "./cursor";

const restore: Array<() => void> = [];
afterEach(() => { for (const undo of restore.splice(0)) undo(); });

/** The SDK is scripted: `stream` gets the custom tools and yields the messages of the run. */
function fixture(stream: (tools: any, run: any) => AsyncGenerator<any>, result: any = { status: "finished", result: "ok" }) {
    const records: any[] = [], cleanup: string[] = [], sent: any[] = [], events: any[] = [];
    let options: any;
    const run: any = { status: "running", wait: async () => { run.status = "finished"; return result; }, cancel: async () => { run.status = "cancelled"; cleanup.push("cancel"); } };
    run.stream = () => stream(options.local.customTools, run);
    const sdk = { agentId: "s1", send: async (m: any) => { sent.push(m); return run; }, close: () => {}, [Symbol.asyncDispose]: async () => { cleanup.push("dispose"); } };
    const create = spyOn(Agent, "create").mockImplementation((async (o: any) => { options = o; return sdk; }) as any);
    const resume = spyOn(Agent, "resume").mockImplementation((async (_id: string, o: any) => { options = o; return sdk; }) as any);
    restore.push(() => create.mockRestore(), () => resume.mockRestore());
    const ctx: any = { env: { HOME: "/offline-not-written" }, fns: {
        llm: { resolveEndpoint: async () => ({ apiKey: "offline-token" }) },
        files: { mkdir: async () => {} },
        llmUsage: { recordResult: async (o: any) => { records.push(o); } },
    } };
    const stop = new AbortController();
    const go = (more: any = {}) => cursor(ctx, null, {
        sessionId: null, workspace: "/w", model: "m", account: "work", prompt: "private prompt", tools: [], signal: stop.signal,
        onSession: async () => {}, emit: async e => { events.push(e); return e.type === "result" ? `kept: ${e.output}` : undefined; }, ...more,
    });
    return { go, stop, records, cleanup, sent, events, create, resume, options: () => options };
}
const quiet = async function* () {};

test("a Hyper tool runs in the turn: the chat gets the call and its result, the model gets the text the chat keeps and the picture", async () => {
    let got: any;
    const f = fixture(async function* (tools) {
        got = await tools.read.execute({ path: "a" }, { toolCallId: "call_a\nfc_b" });
        yield { type: "assistant", message: { content: [{ type: "text", text: "done" }] } };
    });
    const read = { name: "read", description: "", input_schema: {}, call: async () => ({ output: "A", isError: false, content: [{ type: "image" as const, data: "x", mimeType: "image/png" }] }) };
    expect((await f.go({ tools: [read] })).text).toBe("done");
    expect(f.events.map(e => e.type)).toEqual(["action", "result", "text"]);
    expect(f.events[0].id).toMatch(/^[\w-]+$/);
    expect(got).toEqual({ content: [{ type: "text", text: "kept: A" }, { type: "image", data: "x", mimeType: "image/png" }], isError: false });
    expect(f.options().tools).toEqual(["mcp"]);
    expect(f.options().local.cwd).not.toBe("/w");
});

test("the next turn resumes the session; pictures go beside the prompt", async () => {
    const f = fixture(quiet);
    await f.go({ sessionId: "s1", images: [{ data: "i", mimeType: "image/png" }] });
    expect(f.create).not.toHaveBeenCalled();
    expect(f.sent).toEqual([{ text: "private prompt", images: [{ data: "i", mimeType: "image/png" }] }]);
});

test("usage: the total of the run is recorded once, not added to its steps; nothing private is in the record", async () => {
    const usage = { inputTokens: 7, outputTokens: 3, cacheReadTokens: 5, cacheWriteTokens: 2 };
    const f = fixture(async function* () { yield { type: "usage", usage }; yield { type: "usage", usage }; }, { status: "finished", result: "ok", usage: { ...usage, inputTokens: 14 } });
    await f.go();
    expect(f.records).toHaveLength(1);
    expect(f.records[0]).toMatchObject({ provider: "cursor", account: "work", model: "m", api: "sdk", status: "success", usage: { ...usage, inputTokens: 14 } });
    expect(JSON.stringify(f.records)).not.toMatch(/private|offline-token/);
});

test("usage the provider did not report stays unknown", async () => {
    const f = fixture(quiet);
    await f.go();
    expect(f.records[0].usage).toBeUndefined();
});

test("a broken stream keeps the counts known so far, cancels the run and closes the agent", async () => {
    const f = fixture(async function* () { yield { type: "usage", usage: { inputTokens: 4, outputTokens: 0 } }; throw new Error("private diagnostic"); });
    await expect(f.go()).rejects.toThrow("private diagnostic");
    expect(f.records).toHaveLength(1);
    expect(f.records[0]).toMatchObject({ status: "error", usage: { inputTokens: 4, outputTokens: 0 } });
    expect(f.records[0].usage.cacheReadTokens).toBeUndefined();
    expect(JSON.stringify(f.records)).not.toContain("diagnostic");
    expect(f.cleanup).toEqual(["cancel", "dispose"]);
});

test("Stop is an error, not an answer, and waits for the tool still working", async () => {
    const order: string[] = [];
    const f = fixture(async function* (tools) { void tools.bash.execute({}, {}); await Bun.sleep(5); f.stop.abort(new Error("stopped")); });
    const bash = { name: "bash", description: "", input_schema: {}, call: async () => { await Bun.sleep(40); order.push("tool ended"); return { output: "", isError: true }; } };
    await f.go({ tools: [bash] }).catch(() => order.push("turn ended"));
    expect(order).toEqual(["tool ended", "turn ended"]);
    expect(f.records[0].status).toBe("cancelled");
});

test("a tool of Cursor's own stops the turn", async () => {
    const f = fixture(async function* () { yield { type: "tool_call", name: "shell", call_id: "1", status: "running" }; });
    await expect(f.go()).rejects.toThrow('"shell"');
    expect(f.cleanup).toContain("cancel");
});
