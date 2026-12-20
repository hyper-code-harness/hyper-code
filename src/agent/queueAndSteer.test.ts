import { describe, expect, test } from "bun:test";
import { mkDrawCtx, mkTestCtx } from "../_testCtx.entry";

async function waitFor(predicate: () => Promise<boolean> | boolean, timeoutMs = 5_000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (await predicate()) return true;
        await Bun.sleep(15);
    }
    return false;
}

describe("agent Queue + Steer pipeline", () => {
    test("submitting 3 messages while busy enqueues all 3 and dispatches them strictly one-by-one in FIFO order", async () => {
        const ctx: any = await mkTestCtx();

        const agent = await ctx.fns.agent.start({ model: "mock:test", title: "fifo-busy", systemPrompt: "" });
        const seenPerTurn: string[][] = [];
        let turn0Started!: () => void;
        const turn0StartedP = new Promise<void>(resolve => { turn0Started = resolve; });
        let releaseTurn0!: () => void;
        const releaseTurn0P = new Promise<void>(resolve => { releaseTurn0 = resolve; });

        ctx.state.registry.llm.stream = async (_c: any, _s: any, { agent: liveAgent }: any) => {
            const userMsgs = (liveAgent.messages ?? [])
                .filter((m: any) => m.role === "user" && !m.excluded_from_cursor)
                .map((m: any) => String(m.content));
            seenPerTurn.push(userMsgs);
            const latest = userMsgs[userMsgs.length - 1] ?? "";
            if (seenPerTurn.length === 1) {
                turn0Started();
                await releaseTurn0P;
            }
            return { text: `reply:${latest}`, usage: {}, finishReason: "stop", toolCalls: [] };
        };

        await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "M0", debounceMs: 0 });
        const loopPromise = ctx.fns.agent.workerLoop({});
        let finished = false;
        try {
            await turn0StartedP;

            // While M0 is actively running, submit 3 follow-up messages in default (queue) mode.
            const q1 = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "M1" });
            const q2 = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "M2" });
            const q3 = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "M3" });
            expect([q1.queued, q2.queued, q3.queued]).toEqual([true, true, true]);
            expect((await ctx.fns.agent.listQueuedMessages({ agentId: agent.id })).map((q: any) => q.text)).toEqual(["M1", "M2", "M3"]);

            // Transcript must NOT have coalesced M1..M3 into the active M0 turn.
            const midUserMsgs = (await ctx.fns.session.getMessages({ id: agent.id }))
                .filter((m: any) => m.role === "user" && !m.excluded_from_cursor)
                .map((m: any) => m.content);
            expect(midUserMsgs).toEqual(["M0"]);

            releaseTurn0();

            finished = await waitFor(async () => {
                const msgs = await ctx.fns.session.getMessages({ id: agent.id });
                const assistantCount = msgs.filter((m: any) => m.role === "assistant").length;
                const queued = await ctx.fns.agent.listQueuedMessages({ agentId: agent.id });
                const [row] = await ctx.fns.procs.db.select({ sql: "SELECT run_state, next_run_at FROM agents WHERE id = ?", params: [agent.id] });
                return assistantCount === 4 && queued.length === 0 && row.run_state === "idle" && row.next_run_at == null;
            }, 15_000);
        } finally {
            releaseTurn0();
            (ctx.state as any).workerLoopRunning = false;
            ctx.fns.agent.wakeWorker({});
            await loopPromise;
        }

        expect(finished).toBe(true);
        // Each turn saw strictly one new user message in FIFO order — never collapsed.
        expect(seenPerTurn).toEqual([
            ["M0"],
            ["M0", "M1"],
            ["M0", "M1", "M2"],
            ["M0", "M1", "M2", "M3"],
        ]);
        const transcript = (await ctx.fns.session.getMessages({ id: agent.id }))
            .filter((m: any) => !m.excluded_from_cursor)
            .map((m: any) => `${m.role}:${m.content}`);
        expect(transcript).toEqual([
            "user:M0",
            "assistant:reply:M0",
            "user:M1",
            "assistant:reply:M1",
            "user:M2",
            "assistant:reply:M2",
            "user:M3",
            "assistant:reply:M3",
        ]);
    }, 45_000);

    test("rapid burst of 3 messages under debounce window queues messages 2 and 3 and replies to all 3 separately", async () => {
        const ctx: any = await mkTestCtx();

        const agent = await ctx.fns.agent.start({ model: "mock:test", title: "rapid-burst", systemPrompt: "" });
        ctx.state.registry.llm.stream = async (_c: any, _s: any, { agent: liveAgent }: any) => {
            const users = (liveAgent.messages ?? []).filter((m: any) => m.role === "user" && !m.excluded_from_cursor);
            return { text: `ans:${users[users.length - 1]?.content}`, usage: {}, finishReason: "stop", toolCalls: [] };
        };

        const r1 = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "first", debounceMs: 50 });
        const r2 = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "second", debounceMs: 50 });
        const r3 = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "third", debounceMs: 50 });
        expect(r1.queued).toBe(false);
        expect(r2.queued).toBe(true);
        expect(r3.queued).toBe(true);

        const loopPromise = ctx.fns.agent.workerLoop({});
        let done = false;
        try {
            done = await waitFor(async () => {
                const msgs = (await ctx.fns.session.getMessages({ id: agent.id })).filter((m: any) => m.role === "assistant");
                return msgs.length === 3;
            }, 15_000);
        } finally {
            (ctx.state as any).workerLoopRunning = false;
            ctx.fns.agent.wakeWorker({});
            await loopPromise;
        }

        expect(done).toBe(true);
        const transcript = (await ctx.fns.session.getMessages({ id: agent.id }))
            .filter((m: any) => !m.excluded_from_cursor)
            .map((m: any) => `${m.role}:${m.content}`);
        expect(transcript).toEqual([
            "user:first",
            "assistant:ans:first",
            "user:second",
            "assistant:ans:second",
            "user:third",
            "assistant:ans:third",
        ]);
    }, 45_000);

    test("removing a queued item via POST /remove or DELETE prevents it from running", async () => {
        const ctx: any = await mkTestCtx();

        const agent = await ctx.fns.agent.start({ model: "mock:test", title: "remove-item", systemPrompt: "" });
        let started!: () => void;
        const startedP = new Promise<void>(resolve => { started = resolve; });
        let release!: () => void;
        const releaseP = new Promise<void>(resolve => { release = resolve; });

        ctx.state.registry.llm.stream = async (_c: any, _s: any, { agent: liveAgent }: any) => {
            const users = (liveAgent.messages ?? []).filter((m: any) => m.role === "user" && !m.excluded_from_cursor);
            const latest = String(users[users.length - 1]?.content ?? "");
            if (latest === "A") {
                started();
                await releaseP;
            }
            return { text: `ok:${latest}`, usage: {}, finishReason: "stop", toolCalls: [] };
        };

        await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "A", debounceMs: 0 });
        const loopPromise = ctx.fns.agent.workerLoop({});
        let done = false;
        try {
            await startedP;

            const qB = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "B" });
            const qC = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "C" });
            const qD = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "D" });

            // Remove B via POST /remove and D via DELETE.
            const rmPost = await ctx.fns.procs.http.dispatch({ method: "POST", url: `/agent/${agent.id}/queue/${qB.queueItemId}/remove` });
            expect(rmPost.status).toBe(200);
            expect(await rmPost.json()).toMatchObject({ ok: true, removed: true, itemId: qB.queueItemId });

            const rmDel = await ctx.fns.procs.http.dispatch({ method: "DELETE", url: `/agent/${agent.id}/queue/${qD.queueItemId}` });
            expect(rmDel.status).toBe(200);

            expect((await ctx.fns.agent.listQueuedMessages({ agentId: agent.id })).map((q: any) => q.text)).toEqual(["C"]);

            release();
            done = await waitFor(async () => {
                const msgs = (await ctx.fns.session.getMessages({ id: agent.id })).filter((m: any) => m.role === "assistant");
                const queued = await ctx.fns.agent.listQueuedMessages({ agentId: agent.id });
                const [row] = await ctx.fns.procs.db.select({ sql: "SELECT run_state FROM agents WHERE id = ?", params: [agent.id] });
                return msgs.length === 2 && queued.length === 0 && row.run_state === "idle";
            }, 15_000);
        } finally {
            release();
            (ctx.state as any).workerLoopRunning = false;
            ctx.fns.agent.wakeWorker({});
            await loopPromise;
        }

        expect(done).toBe(true);
        const transcript = (await ctx.fns.session.getMessages({ id: agent.id }))
            .filter((m: any) => !m.excluded_from_cursor)
            .map((m: any) => `${m.role}:${m.content}`);
        expect(transcript).toEqual(["user:A", "assistant:ok:A", "user:C", "assistant:ok:C"]);
    }, 45_000);

    test("steer promoted from queue interrupts active sampling immediately and leaves remaining queue intact", async () => {
        const ctx: any = await mkTestCtx();

        const agent = await ctx.fns.agent.start({ model: "mock:test", title: "steer-promote", systemPrompt: "" });
        let streamCalls = 0;
        let firstSamplingStarted!: () => void;
        const firstSamplingStartedP = new Promise<void>(resolve => { firstSamplingStarted = resolve; });

        ctx.state.registry.llm.stream = async (_c: any, _s: any, { agent: liveAgent, signal }: any) => {
            streamCalls++;
            const users = (liveAgent.messages ?? []).filter((m: any) => m.role === "user" && !m.excluded_from_cursor).map((m: any) => String(m.content));
            if (streamCalls === 1) {
                firstSamplingStarted();
                return await new Promise((_resolve, reject) => {
                    signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
                });
            }
            return { text: `saw:${users.join("+")}`, usage: {}, finishReason: "stop", toolCalls: [] };
        };

        await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "slow task", debounceMs: 0 });
        const loopPromise = ctx.fns.agent.workerLoop({});
        let done = false;
        try {
            await firstSamplingStartedP;

            const q1 = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "urgent pivot" });
            const q2 = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "after pivot" });
            expect(q1.queued).toBe(true);
            expect(q2.queued).toBe(true);

            // Promote q1 via POST /agent/:id/queue/:itemId/steer
            const res = await ctx.fns.procs.http.dispatch({ method: "POST", url: `/agent/${agent.id}/queue/${q1.queueItemId}/steer` });
            expect(res.status).toBe(200);
            expect(await res.json()).toMatchObject({ ok: true, steered: true });

            done = await waitFor(async () => {
                const msgs = (await ctx.fns.session.getMessages({ id: agent.id })).filter((m: any) => m.role === "assistant");
                const queued = await ctx.fns.agent.listQueuedMessages({ agentId: agent.id });
                const [row] = await ctx.fns.procs.db.select({ sql: "SELECT run_state, next_run_at FROM agents WHERE id = ?", params: [agent.id] });
                return msgs.length === 2 && queued.length === 0 && row.run_state === "idle" && row.next_run_at == null;
            }, 15_000);
        } finally {
            (ctx.state as any).workerLoopRunning = false;
            ctx.fns.agent.wakeWorker({});
            await loopPromise;
        }

        expect(done).toBe(true);
        // Call 1 was aborted by steering; call 2 saw slow task + urgent pivot; call 3 handled queued "after pivot" separately.
        expect(streamCalls).toBe(3);
        const assistants = (await ctx.fns.session.getMessages({ id: agent.id }))
            .filter((m: any) => m.role === "assistant")
            .map((m: any) => m.content);
        expect(assistants).toEqual([
            "saw:slow task+urgent pivot",
            "saw:slow task+urgent pivot+after pivot",
        ]);
        const userEvents = (await ctx.fns.session.getEvents({ id: agent.id })).filter((e: any) => e.type === "user");
        expect(userEvents.find((e: any) => e.text === "urgent pivot")?.caption).toBe("steered");
        expect(userEvents.find((e: any) => e.text === "after pivot")?.caption).toBeUndefined();
    }, 45_000);

    test("steer mid-tool-batch preserves completed tool result and skips unstarted sibling tool call", async () => {
        const ctx: any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "mock:test", title: "steer-tools", systemPrompt: "" });
        await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "run two tools", debounceMs: 0 });
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'running', run_started_at = ? WHERE id = ?", params: [Date.now(), agent.id] });

        const calledTools: string[] = [];
        let streamRound = 0;
        ctx.state.registry.llm.stream = async () => {
            streamRound++;
            if (streamRound === 1) {
                return {
                    text: "",
                    usage: {},
                    finishReason: "tool_calls",
                    toolCalls: [
                        { id: "c1", name: "t1", args: {} },
                        { id: "c2", name: "t2", args: {} },
                    ],
                };
            }
            return { text: "pivoted after tool 1", usage: {}, finishReason: "stop", toolCalls: [] };
        };
        ctx.state.registry.tools.call = async (_c: any, _s: any, { name }: any) => {
            calledTools.push(name);
            if (name === "t1") {
                // User steers while t1 is running.
                await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "stop after t1 and summarize", mode: "steer" });
            }
            return { output: `done:${name}`, isError: false };
        };

        const res = await ctx.fns.agent.run({ agent, userText: "", userMessageAlreadyAppended: true });
        expect(res.text).toBe("pivoted after tool 1");
        expect(calledTools).toEqual(["t1"]);
        const toolRows = (await ctx.fns.session.getMessages({ id: agent.id })).filter((m: any) => m.role === "tool");
        expect(toolRows.map((m: any) => m.content)).toEqual([
            "done:t1",
            "(t2 skipped — steered by user)",
        ]);
    });

    test("mode=steer when idle runs immediately with debounceMs=0 and no steered caption", async () => {
        const ctx: any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "mock:test", title: "steer-idle", systemPrompt: "" });
        const before = Date.now();
        const out = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "instant idle", mode: "steer", debounceMs: 60_000 });
        expect(out.queued).toBe(false);
        expect(out.steered).toBe(true);
        expect(out.sendAt).toBeGreaterThanOrEqual(before);
        expect(out.sendAt! - before).toBeLessThan(1_000);
        const ev = (await ctx.fns.session.getEvents({ id: agent.id })).find((e: any) => e.type === "user");
        expect(ev.caption).toBeUndefined();
    });

    test("queue persists across agent cache eviction and DB reload; manual stop preserves queue unless clearQueue=true", async () => {
        const ctx: any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "mock:test", title: "durable-queue", systemPrompt: "" });
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'running', run_started_at = ? WHERE id = ?", params: [Date.now(), agent.id] });

        await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "persist 1", requestId: "req-q-1" });
        // Duplicate requestId while queued is ignored cleanly.
        const dup = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "persist 1", requestId: "req-q-1" });
        expect(dup.duplicate).toBe(true);
        await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "persist 2" });

        // Simulate reload: drop in-memory live agent cache and reload from DB.
        delete (ctx.state as any).agent[agent.id];
        const reloaded = await ctx.fns.agent.getLive({ id: agent.id });
        expect(reloaded?.id).toBe(agent.id);
        expect((await ctx.fns.agent.listQueuedMessages({ agentId: agent.id })).map((q: any) => q.text)).toEqual(["persist 1", "persist 2"]);

        // Manual stop without clearQueue keeps queued items intact.
        await ctx.fns.agent.stop({ agent: reloaded, clearQueue: false });
        expect((await ctx.fns.agent.listQueuedMessages({ agentId: agent.id })).map((q: any) => q.text)).toEqual(["persist 1", "persist 2"]);

        // Explicit stop with clearQueue=true clears the queue.
        await ctx.fns.agent.stop({ agent: reloaded, clearQueue: true });
        expect(await ctx.fns.agent.listQueuedMessages({ agentId: agent.id })).toEqual([]);
    });

    test("queueTray model, pure queueTrayDraw, GET /agent/:id/queue, and busy statusBarDraw controls", async () => {
        const drawCtx = await mkDrawCtx();
        expect(drawCtx.fns.agent.queueTrayDraw({ agentId: "a1", heading: "Queued · 0", items: [] })).toBe("");
        const drawn = drawCtx.fns.agent.queueTrayDraw({
            agentId: "a/1",
            heading: "Queued · 1",
            hint: "⌘⇧↵ steer next",
            items: [{
                id: "q1",
                preview: "check <build>",
                fullText: "check <build> full",
                steerLabel: "Steer: check <build>",
                removeLabel: "Remove queued message: check <build>",
            }],
        });
        expect(drawn).toContain("Queued · 1");
        expect(drawn).toContain("⌘⇧↵ steer next");
        expect(drawn).toContain('<ol class="w-queue-list" role="list">');
        expect(drawn).toContain('hx-post="/agent/a%2F1/queue/q1/steer"');
        expect(drawn).toContain('hx-post="/agent/a%2F1/queue/q1/remove"');
        expect(drawn).toContain('aria-label="Steer: check &lt;build&gt;"');
        expect(drawn).toContain('aria-label="Remove queued message: check &lt;build&gt;"');

        const busyStop = drawCtx.fns.agent.statusBarDraw({ agentId: "a/1", part: "stop", busy: true });
        expect(busyStop).toContain('class="w-mode-split" data-mode="queue"');
        expect(busyStop).toContain('data-action="queue-send"');
        expect(busyStop).toContain('data-action="toggle-follow-up-mode"');
        expect(busyStop).toContain('data-action="stop"');
        expect(busyStop).toContain('name="mode" value="queue"');
        expect(busyStop).toContain('data-default-mode="queue"');
        expect(busyStop).toContain('data-opposite-mode="steer"');
        expect(busyStop).not.toContain('data-action="steer-send"');

        const busySteer = drawCtx.fns.agent.statusBarDraw({ agentId: "a/1", part: "stop", busy: true, followUpMode: "steer" });
        expect(busySteer).toContain('class="w-mode-split" data-mode="steer"');
        expect(busySteer).toContain('data-action="steer-send"');
        expect(busySteer).toContain('name="mode" value="steer"');
        expect(busySteer).toContain('data-default-mode="steer"');
        expect(busySteer).toContain('data-opposite-mode="queue"');
        expect(busySteer).not.toContain('data-action="queue-send"');

        const idleStop = drawCtx.fns.agent.statusBarDraw({ agentId: "a/1", part: "stop", busy: false });
        expect(idleStop).not.toContain('data-action="queue-send"');
        expect(idleStop).not.toContain('data-action="steer-send"');
        expect(idleStop).toContain('class="w-send"');

        const ctx: any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "mock:test", title: "tray-route" });
        expect(await ctx.fns.agent.queueTray({ agentId: agent.id, onlyModel: true })).toBeNull();
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'running', run_started_at = ? WHERE id = ?", params: [Date.now(), agent.id] });
        await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "queued item one" });
        const model = await ctx.fns.agent.queueTray({ agentId: agent.id, onlyModel: true });
        expect(model?.heading).toBe("Queued · 1");
        expect(model?.hint).toBe("⌘⇧↵ steer next");
        expect(model?.items[0]?.preview).toBe("queued item one");
        const res = await ctx.fns.procs.http.dispatch({ method: "GET", url: `/agent/${agent.id}/queue` });
        expect(res.status).toBe(200);
        expect(await res.text()).toBe(ctx.fns.agent.queueTrayDraw(model!));
    });

    test("followUpMode setting defaults to queue, toggles per agent to steer, and editQueuedMessage updates in place", async () => {
        const ctx: any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "mock:test", title: "issue-35" });
        expect(await ctx.fns.agent.followUpMode({ agentId: agent.id })).toBe("queue");

        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'running', run_started_at = ? WHERE id = ?", params: [Date.now(), agent.id] });
        const q1 = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "first draft" });
        const q2 = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "second draft" });
        expect(q1.queued).toBe(true);
        expect(q2.queued).toBe(true);

        // Edit first queued message in place via HTTP route; FIFO position must stay first.
        const editRes = await ctx.fns.procs.http.dispatch({
            method: "POST",
            url: `/agent/${agent.id}/queue/${q1.queueItemId}/edit`,
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: "text=" + encodeURIComponent("first edited"),
        });
        expect(editRes.status).toBe(200);
        expect((await ctx.fns.agent.listQueuedMessages({ agentId: agent.id })).map((q: any) => q.text)).toEqual(["first edited", "second draft"]);

        // Toggle per-agent followUpMode to steer.
        const toggleRes = await ctx.fns.procs.http.dispatch({ method: "POST", url: `/agent/${agent.id}/follow-up-mode` });
        expect(toggleRes.status).toBe(200);
        expect(await toggleRes.json()).toEqual({ ok: true, followUpMode: "steer" });
        expect(await ctx.fns.agent.followUpMode({ agentId: agent.id })).toBe("steer");

        // Statusbar stop model now reflects followUpMode: "steer", putting Steer as default primary button.
        const stopModel = await ctx.fns.agent.renderStatusBar({ agentId: agent.id, part: "stop", onlyModel: true });
        expect(stopModel).toEqual({ agentId: agent.id, part: "stop", busy: true, followUpMode: "steer" });
        const stopHtml = ctx.fns.agent.statusBarDraw(stopModel);
        expect(stopHtml).toContain('data-default-mode="steer"');
        expect(stopHtml).toContain('data-opposite-mode="queue"');

        // Default auto submission while busy now steers immediately instead of queuing.
        const steered = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "auto steer now" });
        expect(steered.queued).toBe(false);
        expect(steered.steered).toBe(true);
        // Explicit mode="queue" still queues (the opposite action).
        const explicitQ = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "explicit queue", mode: "queue" });
        expect(explicitQ.queued).toBe(true);
        expect((await ctx.fns.agent.listQueuedMessages({ agentId: agent.id })).map((q: any) => q.text)).toEqual(["first edited", "second draft", "explicit queue"]);
    });

    test("idle agent with leftover queued items after Stop does not deadlock new messages, and parked retry timers are not busy", async () => {
        const ctx: any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "mock:test", title: "no-deadlock", systemPrompt: "" });
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'running', run_started_at = ? WHERE id = ?", params: [Date.now(), agent.id] });
        const q1 = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "leftover after stop" });
        expect(q1.queued).toBe(true);

        // Stop leaves the agent idle (next_run_at = NULL) while keeping the queue row intact.
        await ctx.fns.agent.stop({ agent, clearQueue: false });
        const [afterStop] = await ctx.fns.procs.db.select({ sql: "SELECT run_state, next_run_at FROM agents WHERE id = ?", params: [agent.id] });
        expect(afterStop).toMatchObject({ run_state: "idle", next_run_at: null });

        // Sending a new message while idle must run immediately and schedule next_run_at rather than stranding in queue.
        const fresh = await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "wake back up", debounceMs: 0 });
        expect(fresh.queued).toBe(false);
        expect(fresh.sendAt).not.toBeNull();
        const [afterSubmit] = await ctx.fns.procs.db.select({ sql: "SELECT next_run_at FROM agents WHERE id = ?", params: [agent.id] });
        expect(afterSubmit.next_run_at).not.toBeNull();

        // Parked/errored agent with a future retry timer must not show busy stop controls.
        const now = Date.now();
        await ctx.fns.procs.db.run({
            sql: "UPDATE agents SET run_state = 'idle', next_run_at = ?, last_error = 'rate limited' WHERE id = ?",
            params: [now + 300_000, agent.id],
        });
        const stopModel = await ctx.fns.agent.renderStatusBar({ agentId: agent.id, part: "stop", now, onlyModel: true });
        expect(stopModel).toEqual({ agentId: agent.id, part: "stop", busy: false });
    });

    test("queue HTTP routes return 404 before 204 even when hx-request is true if item is missing", async () => {
        const ctx: any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "mock:test", title: "hx-404" });
        const hxHeaders = { "hx-request": "true" };

        const editRes = await ctx.fns.procs.http.dispatch({
            method: "POST",
            url: `/agent/${agent.id}/queue/missing-item/edit`,
            headers: { ...hxHeaders, "content-type": "application/x-www-form-urlencoded" },
            body: "text=updated",
        });
        expect(editRes.status).toBe(404);

        const removeRes = await ctx.fns.procs.http.dispatch({
            method: "POST",
            url: `/agent/${agent.id}/queue/missing-item/remove`,
            headers: hxHeaders,
        });
        expect(removeRes.status).toBe(404);

        const deleteRes = await ctx.fns.procs.http.dispatch({
            method: "DELETE",
            url: `/agent/${agent.id}/queue/missing-item`,
            headers: hxHeaders,
        });
        expect(deleteRes.status).toBe(404);

        const steerRes = await ctx.fns.procs.http.dispatch({
            method: "POST",
            url: `/agent/${agent.id}/queue/missing-item/steer`,
            headers: hxHeaders,
        });
        expect(steerRes.status).toBe(404);
    });

    test("concurrent dispatchNextQueued pops strictly one item, and errors in submitMessage restore popped queue items", async () => {
        const ctx: any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "mock:test", title: "concurrent-pop" });
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'running', run_started_at = ? WHERE id = ?", params: [Date.now(), agent.id] });
        await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "first queued" });
        await ctx.fns.agent.submitMessage({ agentId: agent.id, text: "second queued" });
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'idle', next_run_at = NULL WHERE id = ?", params: [agent.id] });

        const [d1, d2] = await Promise.all([
            ctx.fns.agent.dispatchNextQueued({ agentId: agent.id }),
            ctx.fns.agent.dispatchNextQueued({ agentId: agent.id }),
        ]);
        expect([d1.dispatched, d2.dispatched].filter(Boolean)).toHaveLength(1);
        expect((await ctx.fns.agent.listQueuedMessages({ agentId: agent.id })).map((q: any) => q.text)).toEqual(["second queued"]);

        // Simulate submitMessage failure during dispatchNextQueued and steerQueuedMessage: row must be restored.
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'idle', next_run_at = NULL WHERE id = ?", params: [agent.id] });
        const origSubmit = ctx.state.registry.agent.submitMessage;
        ctx.state.registry.agent.submitMessage = async () => { throw new Error("db_blip"); };
        try {
            await expect(ctx.fns.agent.dispatchNextQueued({ agentId: agent.id })).rejects.toThrow("db_blip");
            const remaining = await ctx.fns.agent.listQueuedMessages({ agentId: agent.id });
            expect(remaining.map((q: any) => q.text)).toEqual(["second queued"]);
            const [row] = await ctx.fns.procs.db.select({ sql: "SELECT next_run_at FROM agents WHERE id = ?", params: [agent.id] });
            expect(row.next_run_at).toBeNull();

            await expect(ctx.fns.agent.steerQueuedMessage({ agentId: agent.id, itemId: remaining[0]!.id })).rejects.toThrow("db_blip");
            expect((await ctx.fns.agent.listQueuedMessages({ agentId: agent.id })).map((q: any) => q.text)).toEqual(["second queued"]);
        } finally {
            ctx.state.registry.agent.submitMessage = origSubmit;
        }
    });
});
