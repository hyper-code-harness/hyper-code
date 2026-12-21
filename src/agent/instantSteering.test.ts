import { describe, expect, test } from "bun:test";
import run from "./run";
import acceptMessage from "./acceptMessage";
import submitMessage from "./submitMessage";

function harness() {
    const rows: any[] = [{ idx: 0, role: "user", content: "first" }];
    const events: any[] = [];
    const queued: any[] = [];
    const agent: any = { id: "a", model: "mock:test", title: "a", workspaceDir: process.cwd(), systemPrompt: "", messages: [...rows], events, scratchpad: {}, isStreaming: true, abortController: null, samplingAbortController: null };
    let streamCalls = 0;
    let releaseFirstStream: (() => void) | null = null;
    const ctx: any = { state: { agent: { a: agent } }, fns: {
        auth: { actorId: async () => null },
        session: {
            forAgent: () => null,
            appendMessage: async ({ message }: any) => { const row = { ...message, idx: rows.length }; rows.push(row); return row; },
            appendUserMessage: async ({ text }: any) => { const row = { role: "user", content: text, idx: rows.length }; rows.push(row); return row; },
            appendEvent: async ({ event }: any) => events.push(event), appendAssistantEvent: async () => {}, appendErrorEvent: async () => {},
            syncAgentState: async ({ agent }: any) => { agent.messages = rows.map(row => ({ ...row })); return agent; },
            getFullMessages: async () => rows, getMessages: async () => rows,
        },
        procs: { db: { select: async ({ sql }: any) => sql.includes("MAX(idx)") ? [{ i: Math.max(...rows.filter(r => r.role === "user" && !r.excluded_from_cursor).map(r => r.idx), -1) }] : [{ id: "a", run_state: "running" }], run: async () => ({ changes: 1 }) }, ui: { escape: ({ text }: any) => text }, log: { warn: () => {} } },
        settings: { getNumber: async () => 0 }, attachments: { saveUploads: async () => [], commitUploads: async () => {}, resolveContent: async ({ messages }: any) => messages },
        agent: {
            enqueueMessage: async (opts: any) => { const item = { id: `q-${queued.length + 1}`, agentId: opts.agentId, text: opts.text, attachments: opts.attachments ?? [], position: queued.length + 1, createdAt: Date.now() }; queued.push(item); return { duplicate: false, item }; },
            renderEventHtml: async () => "", wakeWorker: () => {}, statusLineForTurn: async () => "", buildLlmRequest: async () => ({ system: "", messages: agent.messages }), functionRag: async () => null, fullSystemPrompt: async () => "", cacheRoot: async () => "a", wireTools: () => [], stashResult: async ({ output }: any) => ({ content: output }),
        },
        llm: { stream: async ({ signal }: any) => { streamCalls++; if (streamCalls === 1) return await new Promise((resolve, reject) => { releaseFirstStream = () => resolve({ text: "first answer", usage: {}, finishReason: "stop", toolCalls: [] }); signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true }); }); return { text: "steered answer", usage: {}, finishReason: "stop", toolCalls: [] }; } },
        markdown: { render: async ({ source }: any) => source }, tools: { runs: () => [], call: async () => ({ output: "" }) }, events: { refreshAgentMeta: () => {} },
    } };
    // acceptMessage parses the request and hands the turn to the real submitMessage.
    ctx.fns.agent.submitMessage = (opts: any) => submitMessage(ctx, null, opts);
    ctx.fns.agent.unarchiveOnMessage = async () => ({ unarchived: false });   // this agent is not archived
    ctx.fns.agent.planOnStop = async () => ({ action: "none", why: "no-task" });   // and has no plan
    ctx.fns.agent.getLive = async ({ id }: any) => ctx.state.agent[id];   // the agent is already in memory
    return { ctx, agent, rows, events, queued, finishFirstStream: () => releaseFirstStream?.(), get streamCalls() { return streamCalls; } };
}

describe("instant steering", () => {
    test("HTTP input with mode=steer aborts active sampling and the same run resamples with fresh history", async () => {
        const h = harness();
        const running = run(h.ctx, null, { agent: h.agent, userText: "", userMessageAlreadyAppended: true });
        while (!h.agent.samplingAbortController) await Bun.sleep(1);
        const response = await acceptMessage(h.ctx, null, { req: new Request("http://localhost/agent/a?debounceSeconds=0&mode=steer", { method: "POST", body: "change direction" }), params: { id: "a" } });
        expect(response.status).toBe(200);
        const body: any = await response.json();
        expect(body.steered).toBe(true);
        expect(body.queued).toBe(false);
        const result = await running;
        expect(h.streamCalls).toBe(2);
        expect(h.rows.some(row => row.role === "user" && row.content === "change direction")).toBe(true);
        expect(h.rows.some(row => row.role === "assistant" && row.content === "steered answer")).toBe(true);
        expect(h.events.some(ev => ev.type === "user" && ev.text === "change direction" && ev.caption === "steered")).toBe(true);
        expect(result.consumedUserIdx).toBe(1);
    });

    test("default HTTP input while busy enqueues without aborting active sampling", async () => {
        const h = harness();
        const running = run(h.ctx, null, { agent: h.agent, userText: "", userMessageAlreadyAppended: true });
        while (!h.agent.samplingAbortController) await Bun.sleep(1);
        const response = await acceptMessage(h.ctx, null, { req: new Request("http://localhost/agent/a?debounceSeconds=0", { method: "POST", body: "follow up later" }), params: { id: "a" } });
        expect(response.status).toBe(200);
        const body: any = await response.json();
        expect(body.queued).toBe(true);
        expect(body.queueItemId).toBe("q-1");
        expect(h.queued.map(q => q.text)).toEqual(["follow up later"]);
        expect(h.agent.samplingAbortController?.signal.aborted).toBe(false);
        h.finishFirstStream();
        const result = await running;
        expect(h.streamCalls).toBe(1);
        expect(h.rows.some(row => row.content === "follow up later")).toBe(false);
        expect(result.consumedUserIdx).toBe(0);
    });
});
