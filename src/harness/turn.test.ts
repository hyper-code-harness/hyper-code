import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

type Run = Parameters<types.harness.Adapter>[0];

/** A chat whose foreign agent is scripted: one function per adapter run. */
async function chat(script: Array<(o: Run) => Promise<{ text: string; usage: null }>>) {
    const ctx: any = await mkTestCtx();
    delete ctx.state.procs.hooks.handlers["agent.promptAugment"];
    const runs: Array<{ sessionId: string | null; prompt: string; tools: string[]; images: any[] }> = [];
    ctx.state.registry.harness.agy = async (_c: any, _s: any, o: Run) => {
        runs.push({ sessionId: o.sessionId, prompt: o.prompt, tools: o.tools.map(t => t.name).sort(), images: o.images ?? [] });
        const step = script.shift();
        if (!step) throw new Error("unexpected run");
        return await step(o);
    };
    const agent = await ctx.fns.agent.start({ model: "agy:gemini-4-neon-high" });
    const say = (text: string) => ctx.fns.agent.run({ agent, userText: text });
    const messages = () => ctx.fns.session.getMessages({ id: agent.id });
    const row = async () => (await ctx.fns.procs.db.select({ sql: "SELECT * FROM harness_sessions WHERE agent_id = ?", params: [agent.id] }))[0];
    return { ctx, agent, runs, say, messages, row };
}
const says = (text: string, id = "s1") => async (o: Run) => { await o.onSession(o.sessionId ?? id); await o.emit({ type: "text", delta: text }); return { text, usage: null }; };

const UPLOAD = "INSERT INTO attachments (id, agent_id, message_idx, blob_hash, original_name, mime_type, kind, size_bytes, storage_path, created_at) VALUES (?, ?, ?, 'h', 'p.png', 'image/png', 'image', 1, '/blobs/p.png', 1)";

describe("harness.turn", () => {
    test("a turn with actions becomes paired rows, a card and one answer; the next turn continues the session", async () => {
        const c = await chat([
            async o => {
                await o.onSession("s1");
                await o.emit({ type: "action", id: "t1", name: "read", args: { title: "File a" } });
                await o.emit({ type: "result", id: "t1", output: "CONTENT", isError: false });
                return { text: "first", usage: null };
            },
            says("second"),
        ]);
        await c.say("one");
        const rows = (await c.messages()).filter((m: any) => m.message_type !== "world_state");
        expect(rows.map((m: any) => m.role)).toEqual(["user", "assistant", "tool", "assistant"]);
        expect(rows[2].tool_call_id).toBe(rows[1].tool_calls[0].id);
        expect(rows[2].content).toBe("CONTENT");
        expect(rows[3].content).toBe("first");
        expect(await c.ctx.fns.procs.db.select({ sql: "SELECT 1 FROM events WHERE agent_id = ? AND type = 'tool_call'", params: [c.agent.id] })).toHaveLength(1);

        await c.say("two");
        expect(c.runs[0]!.sessionId).toBeNull();
        expect(c.runs[1]!.sessionId).toBe("s1");
        expect(c.runs[1]!.prompt).toBe("two");
    });

    test("a failure after sending is not retried by itself; the next message continues the same session with a warning", async () => {
        const c = await chat([
            async o => { await o.onSession("s1"); throw new Error("connection closed"); },
            says("ok"),
        ]);
        const error: any = await c.say("one").catch((e: any) => e);
        expect(error.failure.retryable).toBe(false);
        expect((await c.row()).open).toBe(true);
        await c.say("two");
        expect(c.runs[1]!.sessionId).toBe("s1");
        expect(c.runs[1]!.prompt).toContain("stopped before it finished");
        expect(c.runs[1]!.prompt).toContain("one");
        expect(c.runs[1]!.prompt).toContain("two");
        expect((await c.row()).open).toBe(false);
    });

    test("a failure before sending keeps the message unsent", async () => {
        const c = await chat([async () => { throw new Error("connection closed"); }, says("ok")]);
        const error: any = await c.say("one").catch((e: any) => e);
        expect(error.failure).toBeUndefined();
        expect(await c.row()).toBeUndefined();
        await c.say("two");
        expect(c.runs[1]!.prompt).toContain("one");
        expect(c.runs[1]!.prompt).not.toContain("stopped before it finished");
    });

    test("an answer finished before a crash is written without running the agent again", async () => {
        const c = await chat([says("ready")]);
        await c.say("one");
        const answer = (await c.messages()).at(-1);
        await c.ctx.fns.procs.db.run({ sql: "DELETE FROM messages WHERE agent_id = ? AND idx = ?", params: [c.agent.id, answer.idx] });
        await c.ctx.fns.session.syncAgentState({ agent: c.agent });
        const again = await c.ctx.fns.harness.turn({ agent: c.agent });
        expect(again.text).toBe("ready");
        expect(c.runs).toHaveLength(1);
    });

    test("a status line added after a crash does not hide the finished answer", async () => {
        const c = await chat([says("ready")]);
        await c.say("one");
        const answer = (await c.messages()).at(-1);
        await c.ctx.fns.procs.db.run({ sql: "DELETE FROM messages WHERE agent_id = ? AND idx = ?", params: [c.agent.id, answer.idx] });
        await c.ctx.fns.session.appendMessage({ id: c.agent.id, message: { role: "user", content: "status", message_type: "status_line" } });
        await c.ctx.fns.session.syncAgentState({ agent: c.agent });
        expect((await c.ctx.fns.harness.turn({ agent: c.agent })).text).toBe("ready");
        expect(c.runs).toHaveLength(1);
    });

    test("a message that came while the previous answer was written survives an interrupted turn", async () => {
        const c = await chat([
            async o => {
                await o.onSession("s1");
                await c.ctx.fns.session.appendMessage({ id: c.agent.id, message: { role: "user", content: "LATE" } });
                return { text: "first", usage: null };
            },
            async o => { await o.onSession("s1"); throw new Error("connection closed"); },
            says("ok"),
        ]);
        await c.say("one");
        await c.ctx.fns.session.syncAgentState({ agent: c.agent });
        await c.ctx.fns.harness.turn({ agent: c.agent }).catch(() => undefined);
        await c.say("three");
        expect(c.runs[1]!.prompt).toContain("LATE");
        expect(c.runs[2]!.sessionId).toBe("s1");
        expect(c.runs[2]!.prompt).toContain("LATE");
        expect(c.runs[2]!.prompt).toContain("three");
    });

    test("edited history or a missing session starts a new session from our transcript", async () => {
        const c = await chat([
            says("first"),
            says("second", "s2"),
            async () => { throw Object.assign(new Error("gone"), { sessionMissing: true }); },
            says("third", "s3"),
        ]);
        await c.say("one");
        const first = (await c.messages()).find((m: any) => m.content === "one");
        await c.ctx.fns.session.updateMessageContent({ id: c.agent.id, idx: first.idx, content: "one, corrected" });
        await c.ctx.fns.session.syncAgentState({ agent: c.agent });
        await c.say("two");
        expect(c.runs[1]!.sessionId).toBeNull();
        expect(c.runs[1]!.prompt).toContain("one, corrected");
        await c.say("three");
        expect(c.runs.slice(2).map(r => r.sessionId)).toEqual(["s2", null]);
        expect((await c.row()).session_id).toBe("s3");
    });

    test("only tools allowed to the chat are offered and described; a changed list starts a new session", async () => {
        const c = await chat([says("a"), says("b", "s2"), says("c", "s3")]);
        await c.say("one");
        expect(c.runs[0]!.tools).toEqual(["eval", "find", "grep", "skill"]);
        c.agent.tools = ["grep", "find", "bash"];
        await c.say("two");
        expect(c.runs[1]!.sessionId).toBeNull();
        expect(c.runs[1]!.tools).toEqual(["find", "grep"]);
        expect(c.runs[1]!.prompt).not.toContain('"eval" runs');
        c.agent.tools = ["bash"];
        await c.say("three");
        expect(c.runs[2]!.tools).toEqual([]);
    });

    test("instructions of the chat reach the agent; changed ones start a new session", async () => {
        const c = await chat([says("a"), says("b"), says("c", "s2")]);
        c.agent.systemPrompt = "The code word is OTTER.";
        await c.say("one");
        await c.say("two");
        expect(c.runs[0]!.prompt).toContain("The code word is OTTER.");
        expect(c.runs[1]!.sessionId).toBe("s1");
        c.agent.systemPrompt = "The code word is HERON.";
        await c.say("three");
        expect(c.runs[2]!.sessionId).toBeNull();
        expect(c.runs[2]!.prompt).toContain("The code word is HERON.");
    });

    test("attached pictures are sent once, in a new session and in a continued one", async () => {
        const c = await chat([says("a"), says("b"), says("c")]);
        c.ctx.state.registry.attachments.resolveContent = async (_c: any, _s: any, o: any) => o.messages.map((m: any) => Array.isArray(m.content)
            ? { ...m, content: m.content.map((p: any) => p.type === "image_ref" ? { type: "image", data: p.attachmentId, mimeType: "image/png" } : p) } : m);
        const send = async (id: string) => {
            const { idx } = await c.ctx.fns.session.appendMessage({ id: c.agent.id, message: { role: "user", content: [{ type: "text", text: "look" }, { type: "image_ref", attachmentId: id, fileName: "p.png" }] } });
            await c.ctx.fns.procs.db.run({ sql: UPLOAD, params: [id, c.agent.id, idx] });
            await c.ctx.fns.agent.run({ agent: c.agent, userText: "", userMessageAlreadyAppended: true });
        };
        await send("P1");
        await send("P2");
        await c.say("no picture");
        expect(c.runs.map(r => r.images.map(i => i.data))).toEqual([["P1"], ["P2"], []]);
        expect(c.runs[1]!.sessionId).toBe("s1");
        expect(c.runs[1]!.prompt).toContain("[image 1, attached to this prompt]");
    });

    test("an answer already in the chat is not asked for again when the queue runs the chat once more", async () => {
        const c = await chat([says("ready")]);
        await c.say("one");
        const before = (await c.messages()).filter((m: any) => m.role === "assistant").length;
        await c.ctx.fns.agent.run({ agent: c.agent, userText: "", userMessageAlreadyAppended: true });
        expect(c.runs).toHaveLength(1);
        expect((await c.messages()).filter((m: any) => m.role === "assistant")).toHaveLength(before);
    });

    test("a deleted or edited answer, or an edited result of an action, starts a new session", async () => {
        const acts = (id: string) => async (o: Run) => {
            await o.onSession(id);
            await o.emit({ type: "action", id: "t", name: "read", args: {} });
            await o.emit({ type: "result", id: "t", output: "CONTENT", isError: false });
            return { text: `answer ${id}`, usage: null };
        };
        const c = await chat([says("first"), says("second", "s2"), acts("s3"), acts("s4"), says("last")]);
        await c.say("one");
        // What the queue does after a finished turn: without it the missing answer looks lost in a crash.
        await c.ctx.fns.procs.db.run({ sql: "UPDATE agents SET last_processed_msg_idx = (SELECT MAX(idx) FROM messages WHERE agent_id = agents.id AND role = 'user') WHERE id = ?", params: [c.agent.id] });
        await c.ctx.fns.session.deleteMessageAt({ id: c.agent.id, idx: (await c.messages()).at(-1).idx });
        await c.say("two");
        expect(c.runs[1]!.sessionId).toBeNull();
        await c.ctx.fns.session.updateMessageContent({ id: c.agent.id, idx: (await c.messages()).at(-1).idx, content: "corrected" });
        await c.say("three");
        expect(c.runs[2]!.sessionId).toBeNull();
        expect(c.runs[2]!.prompt).toContain("corrected");
        await c.ctx.fns.session.updateMessageContent({ id: c.agent.id, idx: (await c.messages()).findLast((m: any) => m.role === "tool").idx, content: "REDACTED" });
        await c.say("four");
        expect(c.runs[3]!.sessionId).toBeNull();
        await c.say("five");
        expect(c.runs[4]!.sessionId).toBe("s4");
    });

    test("a fork starts a new session when the inherited history changes", async () => {
        const c = await chat([says("parent"), says("a", "f1"), says("b", "f1"), says("c", "f2")]);
        await c.say("one");
        const parentRows = await c.messages();
        const fork = await c.ctx.fns.agent.start({ model: "agy:gemini-4-neon-high" });
        await c.ctx.fns.procs.db.run({ sql: "UPDATE agents SET parent_id = ?, fork_offset = ? WHERE id = ?", params: [c.agent.id, parentRows.length, fork.id] });
        const say = (userText: string) => c.ctx.fns.agent.run({ agent: fork, userText });
        await say("x");
        await say("y");
        expect(c.runs[2]!.sessionId).toBe("f1");
        await c.ctx.fns.session.updateMessageContent({ id: c.agent.id, idx: parentRows.find((m: any) => m.content === "one").idx, content: "one, corrected" });
        await say("z");
        expect(c.runs[3]!.sessionId).toBeNull();
        expect(c.runs[3]!.prompt).toContain("one, corrected");
    });

    test("Stop while the adapter is closing: the late answer is dropped and the next turn waits for the end", async () => {
        const closing = Promise.withResolvers<void>(), reached = Promise.withResolvers<void>();
        const c = await chat([
            async o => { await o.onSession("s1"); reached.resolve(); await closing.promise; return { text: "LATE", usage: null }; },
            says("next"),
        ]);
        const first = c.say("one").catch((e: any) => e);
        await reached.promise;
        await c.ctx.fns.agent.stop({ agent: c.agent });
        const second = c.say("two");
        await Bun.sleep(100);
        expect(c.runs).toHaveLength(1);
        closing.resolve();
        expect((await first).message).toBe("aborted");
        await second;
        const texts = (await c.messages()).map((m: any) => m.content);
        expect(texts).not.toContain("LATE");
        expect(texts.at(-1)).toBe("next");
        expect(c.runs[1]!.prompt).toContain("stopped before it finished");
        expect((await c.row()).answer.text).toBe("next");
    });

    test("a file of another chat is not opened, even when a message names its id", async () => {
        let readable: string[] | undefined;
        const c = await chat([async o => { readable = o.readable; return await says("ok")(o); }]);
        await c.ctx.fns.procs.db.run({ sql: "INSERT INTO attachments (id, agent_id, blob_hash, original_name, mime_type, kind, size_bytes, storage_path, created_at) VALUES ('X1', 'other', 'h', 'x.png', 'image/png', 'image', 1, '/blobs/x.png', 1)" });
        await c.ctx.fns.session.appendMessage({ id: c.agent.id, message: { role: "user", content: [{ type: "image_ref", attachmentId: "X1", fileName: "x.png" }] } });
        await c.ctx.fns.agent.run({ agent: c.agent, userText: "", userMessageAlreadyAppended: true });
        expect(readable).toEqual([]);
        expect(c.runs[0]!.prompt).toContain("[attachment unavailable]");
        expect(c.runs[0]!.prompt).not.toContain("/blobs/x.png");
    });

    test("a long history loses its oldest part, never the question", async () => {
        const c = await chat([says("ok")]);
        for (let i = 0; i < 6; i++) await c.ctx.fns.session.appendMessage({ id: c.agent.id, message: { role: i % 2 ? "assistant" : "user", content: `part ${i} ` + "я".repeat(25_000) } });
        await c.say("THE QUESTION");
        const { prompt } = c.runs[0]!;
        expect(Buffer.byteLength(prompt)).toBeLessThan(152_000);
        expect(prompt).toContain("THE QUESTION");
        expect(prompt).toContain("part 5");
        expect(prompt).not.toContain("part 0");
        expect(prompt).toContain("older messages of this chat are left out");
    });

    test("its own tools follow the tools of the chat", async () => {
        const got: boolean[][] = [];
        const look = async (o: Run) => { got.push(["read", "edit", "execute", "other"].map(k => o.allows!(k))); return await says("ok")(o); };
        const c = await chat([look, look]);
        await c.say("one");
        c.agent.tools = ["read", "find"];
        await c.say("two");
        expect(got).toEqual([[true, true, true, true], [true, false, false, false]]);
    });

    test("a picture a tool returned before the switch to this agent is still available", async () => {
        let readable: string[] | undefined;
        const c = await chat([async o => { readable = o.readable; return await says("ok")(o); }]);
        await c.ctx.fns.session.appendMessage({ id: c.agent.id, message: { role: "assistant", content: "", tool_calls: [{ id: "t1", name: "read", args: { path: "p.png" } }] } });
        const { idx } = await c.ctx.fns.session.appendMessage({ id: c.agent.id, message: { role: "tool", tool_call_id: "t1", content: [{ type: "image_ref", attachmentId: "T1", fileName: "p.png", view: "shown" }] } });
        await c.ctx.fns.procs.db.run({ sql: UPLOAD, params: ["T1", c.agent.id, idx] });
        await c.say("what was in the picture?");
        expect(readable).toEqual(["/blobs/p.png"]);
        expect(c.runs[0]!.prompt).not.toContain("[attachment unavailable]");
    });

    test("a fork opens files of the messages it inherited, not those its parent got after the fork point", async () => {
        const seenFiles: string[][] = [];
        const look = async (o: Run) => { seenFiles.push(o.readable ?? []); return await says("ok")(o); };
        const c = await chat([look, look]);
        const ref = [{ type: "image_ref", attachmentId: "F1", fileName: "p.png" }];
        const { idx } = await c.ctx.fns.session.appendMessage({ id: c.agent.id, message: { role: "user", content: ref } });
        await c.ctx.fns.procs.db.run({ sql: UPLOAD, params: ["F1", c.agent.id, idx] });
        for (const offset of [0, (await c.messages()).length]) {
            const fork = await c.ctx.fns.agent.start({ model: "agy:gemini-4-neon-high" });
            await c.ctx.fns.procs.db.run({ sql: "UPDATE agents SET parent_id = ?, fork_offset = ? WHERE id = ?", params: [c.agent.id, offset, fork.id] });
            await c.ctx.fns.agent.run({ agent: fork, userText: JSON.stringify(ref) });
        }
        expect(seenFiles).toEqual([[], ["/blobs/p.png"]]);
    });

    test("an answer not drawn before a crash becomes visible even when a new question is already there", async () => {
        const c = await chat([says("ready"), says("next")]);
        await c.say("one");
        await c.ctx.fns.procs.db.run({ sql: "DELETE FROM events WHERE agent_id = ? AND type = 'assistant'", params: [c.agent.id] });
        await c.say("two");
        const drawn = await c.ctx.fns.procs.db.select({ sql: "SELECT payload FROM events WHERE agent_id = ? AND type = 'assistant' ORDER BY idx", params: [c.agent.id] }) as any[];
        expect(drawn.map(e => (typeof e.payload === "string" ? JSON.parse(e.payload) : e.payload).text)).toEqual(["ready", "next"]);
    });

    test("a deleted answer is not written again when the turn is repeated without a new question", async () => {
        const c = await chat([says("ready")]);
        await c.say("one");
        await c.ctx.fns.procs.db.run({ sql: "UPDATE agents SET last_processed_msg_idx = (SELECT MAX(idx) FROM messages WHERE agent_id = agents.id AND role = 'user') WHERE id = ?", params: [c.agent.id] });
        await c.ctx.fns.session.deleteMessageAt({ id: c.agent.id, idx: (await c.messages()).at(-1).idx });
        expect((await c.ctx.fns.harness.turn({ agent: c.agent })).text).toBe("");
        await c.ctx.fns.agent.run({ agent: c.agent, userText: "", userMessageAlreadyAppended: true });
        expect((await c.messages()).filter((m: any) => m.role === "assistant")).toHaveLength(0);
    });

    test("an answer stored but not drawn before a crash becomes visible once", async () => {
        const c = await chat([says("ready")]);
        await c.say("one");
        const drawn = async () => (await c.ctx.fns.procs.db.select({ sql: "SELECT 1 FROM events WHERE agent_id = ? AND type = 'assistant'", params: [c.agent.id] })).length;
        await c.ctx.fns.procs.db.run({ sql: "DELETE FROM events WHERE agent_id = ? AND type = 'assistant'", params: [c.agent.id] });
        for (let i = 0; i < 2; i++) await c.ctx.fns.agent.run({ agent: c.agent, userText: "", userMessageAlreadyAppended: true });
        expect(await drawn()).toBe(1);
        expect(c.runs).toHaveLength(1);
    });

    test("a finished answer lost in a crash is known to the session when a new message comes", async () => {
        const c = await chat([says("ready"), says("both")]);
        await c.say("one");
        await c.ctx.fns.procs.db.run({ sql: "DELETE FROM messages WHERE agent_id = ? AND idx = ?", params: [c.agent.id, (await c.messages()).at(-1).idx] });
        await c.say("two");
        expect(c.runs[1]!.sessionId).toBe("s1");
        expect(c.runs[1]!.prompt).toContain("before your last answer reached the person");
    });

    test("a new message at the moment the answer is saved leaves the turn unfinished in the same session", async () => {
        const c = await chat([says("first"), says("both")]);
        const stop = new AbortController();
        await c.ctx.fns.session.appendMessage({ id: c.agent.id, message: { role: "user", content: "one" } });
        await c.ctx.fns.session.syncAgentState({ agent: c.agent });
        const db = c.ctx.state.registry.procs.db, run = db.run;
        db.run = async (x: any, y: any, o: any) => {
            const done = await run(x, y, o);
            if (/UPDATE harness_sessions/.test(o.sql) && /open = false/.test(o.sql)) stop.abort("new_user_input");
            return done;
        };
        try { await expect(c.ctx.fns.harness.turn({ agent: c.agent, signal: stop.signal })).rejects.toThrow("aborted"); }
        finally { db.run = run; }
        expect(stop.signal.aborted).toBe(true);
        expect((await c.row()).open).toBe(true);
        await c.say("two");
        expect(c.runs[1]!.sessionId).toBe("s1");
        expect(c.runs[1]!.prompt).toContain("one");
        expect(c.runs[1]!.prompt).toContain("two");
    });

    test("a closed goal check gives the agent nothing to answer; an answer that looks like JSON keeps the session", async () => {
        const c = await chat([says("[]"), says("next")]);
        await c.say("one");
        await c.ctx.fns.session.appendMessage({ id: c.agent.id, message: { role: "user", content: "Goal achieved: done", message_type: "goal_feedback", excluded_from_cursor: true } });
        await c.ctx.fns.agent.run({ agent: c.agent, userText: "", userMessageAlreadyAppended: true });
        expect(c.runs).toHaveLength(1);
        await c.say("two");
        expect(c.runs[1]!.sessionId).toBe("s1");
    });

    test("a turn that cannot be closed blocks the next one instead of running beside it", async () => {
        const never = Promise.withResolvers<any>(), reached = Promise.withResolvers<void>();
        const c = await chat([async o => { await o.onSession("s1"); reached.resolve(); return await never.promise; }, says("no")]);
        const first = c.ctx.fns.harness.turn({ agent: c.agent }).catch(() => undefined);
        await reached.promise;
        const sleep = Bun.sleep;
        (Bun as any).sleep = (ms: number) => sleep(ms === 60_000 ? 20 : ms);
        try { await expect(c.ctx.fns.harness.turn({ agent: c.agent })).rejects.toThrow("timed out"); }
        finally { (Bun as any).sleep = sleep; }
        expect(c.runs).toHaveLength(1);
        never.resolve({ text: "x", usage: null });
        await first;
    });

    test("an empty answer is an error, not a finished turn", async () => {
        const c = await chat([async o => { await o.onSession("s1"); return { text: " ", usage: null }; }]);
        await expect(c.say("one")).rejects.toThrow("without an answer");
        expect((await c.row()).open).toBe(true);
    });

    test("attached files may be read and are named by path; deleting the chat forgets its session", async () => {
        let readable: string[] | undefined;
        const c = await chat([async o => { readable = o.readable; return await says("ok")(o); }]);
        const now = Date.now();
        c.ctx.state.registry.attachments.resolveContent = async (_c: any, _s: any, o: any) => o.messages.map((m: any) => Array.isArray(m.content)
            ? { ...m, content: [{ type: "document", fileName: "a.pdf", path: "/blobs/a.pdf" }] } : m);
        const { idx } = await c.ctx.fns.session.appendMessage({ id: c.agent.id, message: { role: "user", content: [{ type: "document_ref", attachmentId: "A1", fileName: "a.pdf" }] } });
        await c.ctx.fns.procs.db.run({ sql: "INSERT INTO attachments (id, agent_id, message_idx, blob_hash, original_name, mime_type, kind, size_bytes, storage_path, created_at) VALUES ('A1', ?, ?, 'h', 'a.pdf', 'application/pdf', 'document', 1, '/blobs/a.pdf', ?)", params: [c.agent.id, idx, now] });
        await c.ctx.fns.agent.run({ agent: c.agent, userText: "", userMessageAlreadyAppended: true });
        expect(readable).toEqual(["/blobs/a.pdf"]);
        expect(c.runs[0]!.prompt).toContain("Path: /blobs/a.pdf");
        await c.ctx.fns.session.delete({ id: c.agent.id });
        expect(await c.row()).toBeUndefined();
    });

    test("side calls of the chat go to a model that llm.call supports", async () => {
        const ctx: any = await mkTestCtx();
        const model = await ctx.fns.settings.get({ module: "harness", scopeType: "global", key: "helperModel" });
        expect(["anthropic", "responses", "openai"]).toContain((await ctx.fns.llm.resolveEndpoint({ model })).api);
    });

    test("Stop ends the turn without an answer and leaves the session open", async () => {
        const c = await chat([async o => {
            await o.onSession("s1");
            setTimeout(() => c.agent.abortController.abort("stopped_by_user"), 10);
            return await new Promise((_, reject) => o.signal.addEventListener("abort", () => reject(o.signal.reason)));
        }]);
        await expect(c.say("one")).rejects.toThrow("aborted");
        expect((await c.messages()).some((m: any) => m.role === "assistant")).toBe(false);
        expect((await c.row()).open).toBe(true);
    });
});

test("harness.serveTools — needs the token, lists and calls only offered tools, refuses after Stop", async () => {
    const ctx: any = await mkTestCtx();
    const stop = new AbortController();
    const calls: any[] = [];
    const mcp = ctx.fns.harness.serveTools({ signal: stop.signal, tools: [{ name: "skill", description: "d", input_schema: { type: "object" }, call: async (a: any) => { calls.push(a); return { output: "done", isError: false }; } }] });
    const post = (method: string, params: any, headers = { Authorization: mcp.config.headers[0].value }) =>
        fetch(mcp.config.url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    try {
        expect((await post("tools/list", {}, { Authorization: "Bearer x" })).status).toBe(401);
        expect((await (await post("tools/list", {})).json() as any).result.tools.map((t: any) => t.name)).toEqual(["skill"]);
        expect((await (await post("tools/call", { name: "eval", arguments: {} })).json() as any).result.isError).toBe(true);
        expect((await (await post("tools/call", { name: "skill", arguments: { a: 1 } })).json() as any).result.content[0].text).toBe("done");
        stop.abort();
        expect((await (await post("tools/call", { name: "skill", arguments: {} })).json() as any).result.isError).toBe(true);
        expect(calls).toEqual([{ a: 1 }]);
    } finally { mcp.close(); }
});

describe("harness.runEval", () => {
    /** The eval tool is replaced by one that starts a job row and waits for its end. */
    async function evalChat() {
        const ctx: any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "agy:gemini-4-neon-high" });
        const calls: any[] = [], cancelled: string[] = [];
        const ended = Promise.withResolvers<void>();
        ctx.state.registry.tools.call = async (_c: any, _s: any, o: any) => {
            calls.push(o.args);
            if (o.args.code === "quick") return { output: "42", isError: false };
            await Bun.sleep(50); // Stop may come before the job exists
            const now = Date.now();
            await ctx.fns.procs.db.run({ sql: "INSERT INTO jobs (id, execution_id, kind, runner, spec, state, status, agent_id, prompt, created_at, updated_at) VALUES ('j1', 'j1', 'exec', 'bash', '{}'::jsonb, '{}'::jsonb, 'running', ?, ?, ?, ?)", params: [agent.id, o.args.background.wake, now, now] });
            await ended.promise;
            return { output: "[cancelled]", isError: true };
        };
        ctx.state.registry.jobs.cancel = async (_c: any, _s: any, o: any) => {
            cancelled.push(o.id);
            await ctx.fns.procs.db.run({ sql: "UPDATE jobs SET status = 'succeeded' WHERE id = ?", params: [o.id] });
            ended.resolve();
        };
        return { ctx, agent, calls, cancelled };
    }

    test("Stop cancels the process of the running code, even when it comes before the process has started", async () => {
        const c = await evalChat();
        const stop = new AbortController();
        const running = c.ctx.fns.harness.runEval({ agent: c.agent, args: { code: "slow" }, signal: stop.signal });
        stop.abort(new Error("stopped"));
        const r = await running;
        expect(c.cancelled).toEqual(["j1"]);
        expect(r.output).toContain("stopped together with the turn");
    });

    test("ordinary code returns its output; code sent to the background by the agent stays an ordinary job", async () => {
        const c = await evalChat();
        const signal = new AbortController().signal;
        expect(await c.ctx.fns.harness.runEval({ agent: c.agent, args: { code: "quick" }, signal })).toEqual({ output: "42", isError: false });
        expect(c.calls[0].background.afterMs).toBeGreaterThan(0);
        await c.ctx.fns.harness.runEval({ agent: c.agent, args: { code: "quick", background: true }, signal });
        expect(c.calls[1].background).toBe(true);
    });
});
