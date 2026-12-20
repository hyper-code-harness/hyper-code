import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

type MockTurn = {
    text?: string;
    toolCalls?: Array<{ id?: string; name: string; args?: Record<string, any> }>;
};

async function quietCtx() {
    const ctx: any = await mkTestCtx();
    delete ctx.state.procs.hooks.handlers["agent.promptAugment"];
    ctx.state.registry.workspaceInstructions.load = async (_c: any, _s: any, opts: any) => ({
        dir: opts.dir,
        host: opts.host ?? "",
        root: opts.dir,
        sources: [],
        warnings: [],
    });
    return ctx;
}

function scriptStream(ctx: any, turns: MockTurn[], defaultText = "done") {
    let idx = 0;
    ctx.state.registry.llm.stream = async () => {
        const turn = turns[idx++];
        if (!turn) return { text: defaultText, thinking: "", finishReason: "stop", usage: null, toolCalls: [] };
        const toolCalls = (turn.toolCalls ?? []).map((call, i) => ({
            id: call.id ?? `call_${idx}_${i}`,
            name: call.name,
            args: call.args ?? {},
        }));
        return {
            text: String(turn.text ?? ""),
            thinking: "",
            finishReason: toolCalls.length ? "tool_calls" : "stop",
            usage: null,
            toolCalls,
        };
    };
    return () => idx;
}

describe("agent.run plan continuation", () => {
    test("real progress with tool calls across 3+ intermediate reports completes the active task without hitting stall limit", async () => {
        const ctx: any = await quietCtx();
        let reads = 0;
        const agent = await ctx.fns.agent.start({ model: "mock:test" });
        scriptStream(ctx, [
            { text: "Checking step 1.", toolCalls: [{ name: "read", args: { path: "a.ts" } }] },
            { text: "Ran 10 tests, still checking organization save." },
            { text: "Checking step 2.", toolCalls: [{ name: "read", args: { path: "b.ts" } }] },
            { text: "Organization save verified, still checking UI scenario." },
            { text: "Checking step 3.", toolCalls: [{ name: "read", args: { path: "c.ts" } }] },
            { text: "UI verified, running final check." },
            { text: "Finishing.", toolCalls: [{ name: "read", args: { path: "done.ts" } }] },
            { text: "Implementation and verification complete." },
        ]);
        await ctx.fns.session.plan({
            agent,
            title: "Ship feature",
            tasks: [{ id: "implement", title: "Implement feature", instructions: "Finish and verify" }],
        });

        ctx.fns.files.read = async (_c: any, _s: any, o: any) => {
            const out = `FILE:${o.path}:${++reads}`;
            if (o.path === "done.ts") {
                await ctx.fns.session.done({ agent, id: "implement" });
            }
            return out;
        };

        const result: any = await ctx.fns.agent.run({ agent, userText: "go" });
        expect(result.text).toBe("Implementation and verification complete.");
        expect(result.planPaused).toBeUndefined();
        expect(reads).toBe(4);
        expect(agent.scratchpad.plan.pausedAt).toBeNull();
        expect(agent.scratchpad.plan.tasks[0].status).toBe("done");

        const msgs = await ctx.fns.session.getMessages({ id: agent.id, includeExcluded: true });
        expect(msgs.filter((m: any) => m.message_type === "plan_feedback")).toHaveLength(3);
        expect(msgs.filter((m: any) => m.message_type === "plan_paused")).toHaveLength(0);

        const events = await ctx.fns.session.getEvents({ id: agent.id });
        expect(events.filter((e: any) => e.type === "plan_paused")).toHaveLength(0);
    });

    test("empty text-only repeats hit stall limit after 2 nudges, pause the plan, and emit a visible notice with remaining steps", async () => {
        const ctx: any = await quietCtx();
        const agent = await ctx.fns.agent.start({ model: "mock:test" });
        scriptStream(ctx, [
            { text: "still checking organization save..." },
            { text: "still checking organization save..." },
            { text: "still checking organization save..." },
            { text: "THIS TURN MUST NOT RUN" },
        ]);
        await ctx.fns.session.plan({
            agent,
            title: "Org save",
            tasks: [
                { id: "implement", title: "Implement organization save", instructions: "Save form" },
                { id: "e2e", title: "Run E2E UI scenario", instructions: "Check browser" },
            ],
        });

        const result: any = await ctx.fns.agent.run({ agent, userText: "start" });
        expect(result.planPaused).toBe(true);
        expect(agent.scratchpad.plan.pausedAt).toBeGreaterThan(0);
        expect(agent.scratchpad.plan.pauseReason).toBe("stall_limit");
        expect(agent.scratchpad.plan.tasks[0].activeSince).toBeNull();

        const loaded = await ctx.fns.session.load({ id: agent.id });
        expect(loaded.scratchpad.plan.pausedAt).toBe(agent.scratchpad.plan.pausedAt);
        expect(loaded.scratchpad.plan.pauseReason).toBe("stall_limit");

        const msgs = await ctx.fns.session.getMessages({ id: agent.id, includeExcluded: true });
        expect(msgs.filter((m: any) => m.message_type === "plan_feedback")).toHaveLength(2);
        expect(msgs.some((m: any) => String(m.content).includes("THIS TURN MUST NOT RUN"))).toBe(false);

        const pausedMsgs = msgs.filter((m: any) => m.message_type === "plan_paused");
        expect(pausedMsgs).toHaveLength(1);
        expect(pausedMsgs[0]!.excluded_from_cursor).toBe(true);
        expect(String(pausedMsgs[0]!.content)).toContain("Implement organization save");
        expect(String(pausedMsgs[0]!.content)).toContain("Run E2E UI scenario");
        expect(String(pausedMsgs[0]!.content)).toContain("without tool calls or plan changes");

        const ordinaryUser = (await ctx.fns.procs.db.select({
            sql: "SELECT idx FROM messages WHERE agent_id = ? AND role = 'user' AND excluded_from_cursor = 0 ORDER BY idx",
            params: [agent.id],
        }))[0];
        expect(result.consumedUserIdx).toBe(Number(ordinaryUser.idx));

        const events = await ctx.fns.session.getEvents({ id: agent.id });
        const pausedEvent = events.find((e: any) => e.type === "plan_paused");
        expect(pausedEvent).toMatchObject({
            type: "plan_paused",
            reason: "stall_limit",
            taskId: "implement",
            taskTitle: "Implement organization save",
            messageIdx: pausedMsgs[0]!.idx,
            remaining: [
                { id: "implement", title: "Implement organization save", status: "active" },
                { id: "e2e", title: "Run E2E UI scenario", status: "pending" },
            ],
        });

        // A new user message resumes the paused plan and clears pauseReason.
        scriptStream(ctx, [
            { text: "Resuming and closing.", toolCalls: [{ name: "read", args: { path: "finish.ts" } }] },
            { text: "Done." },
        ]);
        ctx.fns.files.read = async () => {
            await ctx.fns.session.done({ agent, id: "implement" });
            await ctx.fns.session.done({ agent, id: "e2e" });
            return "OK";
        };
        await ctx.fns.agent.run({ agent, userText: "please continue" });
        expect(agent.scratchpad.plan.pausedAt).toBeNull();
        expect(agent.scratchpad.plan.pauseReason).toBeNull();
        expect(agent.scratchpad.plan.tasks.every((t: any) => t.status === "done")).toBe(true);
    });

    test("real progress resets the consecutive stall counter on the active task", async () => {
        const ctx: any = await quietCtx();
        ctx.fns.files.read = async () => "CONTENT";
        const agent = await ctx.fns.agent.start({ model: "mock:test" });
        scriptStream(ctx, [
            { text: "empty stall 1" },
            { toolCalls: [{ name: "read", args: { path: "x.ts" } }] },
            { text: "made progress after reading x.ts" },
            { text: "empty stall after progress 1" },
            { text: "empty stall after progress 2" },
            { text: "empty stall after progress 3 — triggers pause" },
            { text: "MUST NOT RUN" },
        ]);
        await ctx.fns.session.plan({
            agent,
            tasks: [{ id: "work", title: "Work" }],
        });

        const result: any = await ctx.fns.agent.run({ agent, userText: "go" });
        expect(result.planPaused).toBe(true);
        expect(agent.scratchpad.plan.pausedAt).toBeGreaterThan(0);
        expect(agent.scratchpad.plan.pauseReason).toBe("stall_limit");

        const msgs = await ctx.fns.session.getMessages({ id: agent.id, includeExcluded: true });
        // 1 initial stall + 1 productive continuation (resets stall count) + 2 post-progress stalls = 4 nudges.
        expect(msgs.filter((m: any) => m.message_type === "plan_feedback")).toHaveLength(4);
        expect(msgs.some((m: any) => String(m.content).includes("MUST NOT RUN"))).toBe(false);
    });

    test("plan state change between turns counts as progress and resets stall count", async () => {
        const ctx: any = await quietCtx();
        const agent = await ctx.fns.agent.start({ model: "mock:test" });
        await ctx.fns.session.plan({
            agent,
            tasks: [
                { id: "step1", title: "Step 1" },
                { id: "step2", title: "Step 2" },
            ],
        });

        let calls = 0;
        ctx.state.registry.llm.stream = async () => {
            calls++;
            if (calls === 1) return { text: "stall 1 on step1", usage: null, finishReason: "stop", toolCalls: [] };
            if (calls === 2) {
                // External or side-effect plan update advances to step2.
                await ctx.fns.session.done({ agent, id: "step1" });
                return { text: "moving to step2", usage: null, finishReason: "stop", toolCalls: [] };
            }
            if (calls === 3) {
                await ctx.fns.session.done({ agent, id: "step2" });
                return { text: "all complete", usage: null, finishReason: "stop", toolCalls: [] };
            }
            return { text: "unexpected", usage: null, finishReason: "stop", toolCalls: [] };
        };

        const result: any = await ctx.fns.agent.run({ agent, userText: "go" });
        expect(result.text).toBe("all complete");
        expect(result.planPaused).toBeUndefined();
        expect(calls).toBe(3);
        expect(agent.scratchpad.plan.pausedAt).toBeNull();
        expect(agent.scratchpad.plan.tasks.every((t: any) => t.status === "done")).toBe(true);
    });

    test("productive continuations are bounded by the per-run safety ceiling and pause visibly", async () => {
        const ctx: any = await quietCtx();
        let reads = 0;
        ctx.fns.files.read = async () => `DATA:${++reads}`;

        const turns: MockTurn[] = [];
        for (let i = 1; i <= 25; i++) {
            turns.push({ toolCalls: [{ name: "read", args: { path: `f${i}.ts` } }] });
            turns.push({ text: `intermediate progress report ${i}` });
        }
        const agent = await ctx.fns.agent.start({ model: "mock:test" });
        scriptStream(ctx, turns);
        await ctx.fns.session.plan({
            agent,
            title: "Long run",
            tasks: [
                { id: "loop", title: "Run checks" },
                { id: "wrap", title: "Summarize results" },
            ],
        });

        const result: any = await ctx.fns.agent.run({ agent, userText: "go" });
        expect(result.planPaused).toBe(true);
        expect(reads).toBe(21);
        expect(agent.scratchpad.plan.pausedAt).toBeGreaterThan(0);
        expect(agent.scratchpad.plan.pauseReason).toBe("continuation_budget");
        expect(agent.scratchpad.plan.tasks[0].activeSince).toBeNull();

        const msgs = await ctx.fns.session.getMessages({ id: agent.id, includeExcluded: true });
        expect(msgs.filter((m: any) => m.message_type === "plan_feedback")).toHaveLength(20);

        const pausedMsgs = msgs.filter((m: any) => m.message_type === "plan_paused");
        expect(pausedMsgs).toHaveLength(1);
        expect(String(pausedMsgs[0]!.content)).toContain("20-continuation budget");
        expect(String(pausedMsgs[0]!.content)).toContain("Run checks");
        expect(String(pausedMsgs[0]!.content)).toContain("Summarize results");

        const events = await ctx.fns.session.getEvents({ id: agent.id });
        const pausedEvent = events.find((e: any) => e.type === "plan_paused");
        expect(pausedEvent).toMatchObject({
            type: "plan_paused",
            reason: "continuation_budget",
            taskId: "loop",
            remaining: [
                { id: "loop", title: "Run checks", status: "active" },
                { id: "wrap", title: "Summarize results", status: "pending" },
            ],
        });
    });

    test("empty replies without text or tool calls while a plan is active still pause visibly instead of stopping silently", async () => {
        const ctx: any = await quietCtx();
        const agent = await ctx.fns.agent.start({ model: "mock:test" });
        scriptStream(ctx, [{ text: "" }, { text: "" }, { text: "" }]);
        await ctx.fns.session.plan({
            agent,
            tasks: [{ id: "work", title: "Finish task" }],
        });

        const result: any = await ctx.fns.agent.run({ agent, userText: "go" });
        expect(result.planPaused).toBe(true);
        expect(agent.scratchpad.plan.pausedAt).toBeGreaterThan(0);
        expect(agent.scratchpad.plan.pauseReason).toBe("stall_limit");

        const events = await ctx.fns.session.getEvents({ id: agent.id });
        expect(events.some((e: any) => e.type === "plan_paused" && e.taskId === "work")).toBe(true);
    });
});
