import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

// A run must not end silently while a plan task is active (issue #30). The agent judges its own progress; the
// runtime only refuses a stop that closes nothing and waits for nothing, and reminds the agent to go on or to
// close the task: session.done, session.skip, session.pausePlan.
async function setup(turns: any[], tasks = ["a", "b", "c"]) {
    const ctx: any = await mkTestCtx();
    delete ctx.state.procs.hooks.handlers["agent.promptAugment"];
    ctx.state.registry.workspaceInstructions.load = async (_c: any, _s: any, opts: any) => ({ dir: opts.dir, host: opts.host ?? "", root: opts.dir, sources: [], warnings: [] });
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    // The model is scripted here, not through scratchpad.mockLLM: session.done and friends replace agent.scratchpad
    // with the stored copy, which would restart a turn counter kept inside it.
    const model = { turns, calls: 0 };
    ctx.state.registry.llm.stream = async () => {
        const n = model.calls++;
        const turn = model.turns[n];
        const toolCalls = (turn?.toolCalls ?? []).map((c: any, i: number) => ({ id: `call_${n}_${i}`, name: c.name, args: c.args ?? {} }));
        return { text: String(turn ? turn.text ?? "" : "still thinking"), thinking: "", finishReason: toolCalls.length ? "tool_calls" : "stop", usage: null, toolCalls };
    };
    if (tasks.length) await ctx.fns.session.plan({ agent, title: "Ship", tasks: tasks.map(id => ({ id, title: `Task ${id}`, instructions: `Do ${id}` })) });
    // The model acts on its plan through one stubbed tool: read "done:a", "skip:b:<reason>", "pause:<reason>".
    ctx.fns.files.read = async (_c: any, _s: any, o: any) => {
        const [verb, x, y] = String(o.path).split(":");
        if (verb === "done") return JSON.stringify(await ctx.fns.session.done({ agent, id: x }));
        if (verb === "skip") return JSON.stringify(await ctx.fns.session.skip({ agent, id: x, reason: y }));
        if (verb === "pause") return JSON.stringify(await ctx.fns.session.pausePlan({ agent, reason: x }));
        return "file";
    };
    const act = (path: string) => ({ toolCalls: [{ name: "read", args: { path } }] });
    const reminders = async () => (await ctx.fns.session.getMessages({ id: agent.id, includeExcluded: true })).filter((m: any) => m.message_type === "plan_feedback");
    const plan = async () => JSON.parse(String((await ctx.fns.procs.db.select({ sql: "SELECT scratchpad FROM agents WHERE id = ?", params: [agent.id] }))[0].scratchpad)).plan;
    const events = async (type: string) => (await ctx.fns.session.getEvents({ id: agent.id })).filter((e: any) => e.type === type);
    return { ctx, agent, model, act, reminders, plan, events };
}

describe("a stop with an active plan task", () => {
    test("is reminded; session.done, session.skip and session.pausePlan each end it", async () => {
        const h = await setup([]);
        h.model.turns = [
            { text: "half of a is done" },          // stop with a open → reminder
            h.act("done:a"),
            { text: "b is not needed" },            // stop with b open → reminder
            h.act("skip:b:covered by a"),
            h.act("pause:the build is red and I do not see why"),
            { text: "I am stuck on c" },            // the plan is paused by the agent → the run ends
            { text: "THIS TURN MUST NOT RUN" },
        ];
        await h.ctx.fns.agent.run({ agent: h.agent, userText: "go" });

        const sent = await h.reminders();
        expect(sent.map((m: any) => /\(id: (\w+)\)/.exec(String(m.content))?.[1])).toEqual(["a", "b"]);
        expect(String(sent[0].content)).toContain("Reminder 1 of 20");
        expect(String(sent[0].content)).toContain('session.skip({ agent, id: "a"');
        const plan = await h.plan();
        expect(plan.tasks.map((t: any) => t.status)).toEqual(["done", "skipped", "active"]);
        expect(plan.tasks[1].skipReason).toBe("covered by a");
        expect(plan).toMatchObject({ pauseReason: "agent", pauseNote: "the build is red and I do not see why" });
        expect(plan.tasks[2].activeSince).toBeNull();

        // The pause is a card for the person, never a row of the model's history.
        const card = (await h.events("plan_paused"))[0];
        expect(card).toMatchObject({ by: "agent", taskId: "c", reason: "the build is red and I do not see why" });
        expect((await h.events("plan_task_skipped"))[0]).toMatchObject({ taskId: "b", reason: "covered by a" });
        const all = await h.ctx.fns.session.getMessages({ id: h.agent.id, includeExcluded: true });
        expect(all.filter((m: any) => m.role === "user").some((m: any) => /paused/i.test(String(m.content)) && m.message_type !== "plan_feedback")).toBe(false);
        expect(all.some((m: any) => String(m.content).includes("THIS TURN MUST NOT RUN"))).toBe(false);
    });

    test("a working agent that reports between steps is carried to the end of its task", async () => {
        const h = await setup([], ["a"]);
        h.model.turns = [
            { text: "report 1" }, h.act("x"), { text: "report 2" }, h.act("x"), { text: "report 3" }, h.act("x"),
            { text: "report 4" }, h.act("x"), { text: "report 5" }, h.act("x"), { text: "report 6" }, h.act("done:a"), { text: "all done" },
        ];
        const result = await h.ctx.fns.agent.run({ agent: h.agent, userText: "go" });
        expect((await h.plan()).tasks[0].status).toBe("done");
        expect(await h.reminders()).toHaveLength(6);
        expect(result.text).toBe("all done");
    });

    test("twenty ignored reminders about one task pause the plan with a card", async () => {
        const h = await setup([], ["a"]);
        const result = await h.ctx.fns.agent.run({ agent: h.agent, userText: "go" });
        const sent = await h.reminders();
        expect(sent).toHaveLength(20);
        expect(String(sent[19].content)).toContain("Reminder 20 of 20");
        expect(h.model.calls).toBe(21);
        expect(await h.plan()).toMatchObject({ pauseReason: "limit" });
        expect((await h.events("plan_paused"))[0]).toMatchObject({ by: "limit", taskId: "a" });
        expect(result.text).toBe("still thinking");
        // Reminders never move the cursor of the person's messages.
        const rows = await h.ctx.fns.procs.db.select({ sql: "SELECT excluded_from_cursor FROM messages WHERE agent_id = ? AND message_type = 'plan_feedback'", params: [h.agent.id] });
        expect(rows.every((row: any) => Number(row.excluded_from_cursor) === 1)).toBe(true);
    });

    test("closing a task starts the count again: the limit is per task, not per run", async () => {
        const h = await setup([], ["a", "b"]);
        h.model.turns = [...Array.from({ length: 15 }, () => ({ text: "thinking about a" })), h.act("done:a"), ...Array.from({ length: 15 }, () => ({ text: "thinking about b" })), h.act("done:b"), { text: "finished" }];
        await h.ctx.fns.agent.run({ agent: h.agent, userText: "go" });
        const plan = await h.plan();
        expect(plan.tasks.map((t: any) => t.status)).toEqual(["done", "done"]);
        expect(plan.pausedAt ?? null).toBeNull();
        expect(await h.reminders()).toHaveLength(30);
    });

    test("empty replies do not stack reminders: the last one is rewritten with the new count", async () => {
        const h = await setup([], ["a"]);
        h.model.turns = [{ text: "" }, { text: "" }, { text: "" }, h.act("done:a"), { text: "ok" }];
        await h.ctx.fns.agent.run({ agent: h.agent, userText: "go" });
        const sent = await h.reminders();
        expect(sent).toHaveLength(1);
        expect(String(sent[0].content)).toContain("Reminder 3 of 20");
        expect((await h.plan()).tasks[0].status).toBe("done");
    });

    test("a published HTML answer is followed by a reminder; the answer is published once", async () => {
        const h = await setup([], ["a"]);
        h.model.turns = [
            { toolCalls: [{ name: "respondHtml", args: { html: "<p>report</p>", text: "Report" } }] },
            h.act("done:a"),
            { text: "closed" },
        ];
        const result = await h.ctx.fns.agent.run({ agent: h.agent, userText: "go" });
        expect((await h.events("assistant")).filter((e: any) => e.terminal)).toHaveLength(1);
        expect(await h.reminders()).toHaveLength(1);
        expect((await h.plan()).tasks[0].status).toBe("done");
        expect(result.text).toBe("closed");
    });

    test("without a plan a published HTML answer still ends the run at once", async () => {
        const h = await setup([{ toolCalls: [{ name: "respondHtml", args: { html: "<p>x</p>", text: "X" } }] }, { text: "THIS TURN MUST NOT RUN" }], []);
        const result = await h.ctx.fns.agent.run({ agent: h.agent, userText: "go" });
        expect(result).toMatchObject({ terminal: true, text: "X" });
        expect(h.model.calls).toBe(1);
    });

    test("only the person's own message gives the reminders a fresh count", async () => {
        const h = await setup([], ["a"]);
        const original = h.ctx.state.registry.agent.planOnStop;
        let calls = 0;
        h.ctx.state.registry.agent.planOnStop = async (c: any, s: any, o: any) => {
            calls++;
            // A job result arrives after the 3rd stop, the person writes after the 6th.
            if (calls === 3) await h.ctx.fns.session.appendMessage({ id: h.agent.id, message: { role: "user", content: "job finished", message_type: "job_result" } });
            if (calls === 6) await h.ctx.fns.session.appendMessage({ id: h.agent.id, message: { role: "user", content: "try the other way" } });
            if (calls === 9) await h.ctx.fns.session.done({ agent: h.agent, id: "a" });
            return original(c, s, o);
        };
        await h.ctx.fns.agent.run({ agent: h.agent, userText: "go" });
        const counts = (await h.reminders()).map((m: any) => Number(/Reminder (\d+) of/.exec(String(m.content))?.[1]));
        expect(counts).toEqual([1, 2, 3, 4, 5, 6, 1, 2]);
    });
});

describe("the plan is asked before the goal", () => {
    async function withGoal(turns: any[]) {
        const h = await setup(turns, ["a"]);
        h.agent.goal = { enabled: true, statement: "Goal", maxIterations: 3 };
        await h.ctx.fns.session.save({ agent: h.agent });
        let checks = 0;
        h.ctx.state.registry.agent.checkGoal = async () => ++checks === 1 ? { status: "continue", reason: "not yet", nextStep: "more" } : { status: "achieved", reason: "done" };
        return { h, checks: () => checks };
    }

    test("an open task is reminded first; the goal is judged once the plan lets the run stop", async () => {
        const { h, checks } = await withGoal([]);
        h.model.turns = [{ text: "first" }, h.act("done:a"), { text: "third" }, { text: "fourth" }];
        await h.ctx.fns.agent.run({ agent: h.agent, userText: "go" });
        const all = await h.ctx.fns.session.getMessages({ id: h.agent.id, includeExcluded: true });
        expect(all.filter((m: any) => m.message_type === "plan_feedback" || m.message_type === "goal_feedback").map((m: any) => m.message_type)).toEqual(["plan_feedback", "goal_feedback", "goal_feedback"]);
        expect(checks()).toBe(2);
    });

    test("a plan the agent paused ends the run: the goal checker does not push it on", async () => {
        const { h, checks } = await withGoal([]);
        h.model.turns = [h.act("pause:need the database password"), { text: "I need the password" }, { text: "THIS TURN MUST NOT RUN" }];
        await h.ctx.fns.agent.run({ agent: h.agent, userText: "go" });
        expect(checks()).toBe(0);
        expect(h.model.calls).toBe(2);
    });
});

describe("agent.planOnStop: a stop that waits for something is allowed", () => {
    const job = (ctx: any, agentId: string, over: Record<string, any>) => ctx.fns.procs.db.run({
        sql: "INSERT INTO jobs (id, kind, runner, spec, status, agent_id, execution_id, created_at, updated_at) VALUES (?, ?, ?, ?::jsonb, ?, ?, ?, ?, ?)",
        params: [over.id, over.kind ?? "schedule", over.runner, JSON.stringify(over.spec ?? {}), over.status ?? "running", agentId, over.id, Date.now(), Date.now()],
    });
    const input = (ctx: any, agentId: string, id: string, createdAt: number, state = "open") => ctx.fns.procs.db.run({
        sql: "INSERT INTO inputs (id, agent_id, kind, state, created_at, updated_at) VALUES (?, ?, 'confirm', ?, ?, ?)", params: [id, agentId, state, createdAt, createdAt],
    });
    const ask = (h: any) => h.ctx.fns.agent.planOnStop({ agent: h.agent, reminders: 0 });

    test("no task, a paused plan: nothing to say", async () => {
        const none = await setup([], []);
        expect(await ask(none)).toEqual({ action: "none", why: "no-task" });
        const h = await setup([], ["a"]);
        expect((await ask(h)).action).toBe("remind");
        await h.ctx.fns.session.pausePlan({ agent: h.agent, reason: "stuck" });
        expect(await ask(h)).toEqual({ action: "none", why: "paused", pausedBy: "agent" });
    });

    test("a running background job, a one-shot wake or watch count; cron, an edge watch, a subscription and a finished job do not", async () => {
        for (const [over, waits] of [
            [{ kind: "exec", runner: "bash" }, true],
            [{ runner: "at" }, true],
            [{ runner: "watch", spec: { mode: "once" } }, true],
            [{ runner: "watch", spec: { mode: "edge" } }, false],
            [{ runner: "cron" }, false],
            [{ runner: "sleep" }, false],
            [{ kind: "subscription", runner: "attach" }, false],
            [{ kind: "exec", runner: "bash", status: "succeeded" }, false],
        ] as Array<[Record<string, any>, boolean]>) {
            const h = await setup([], ["a"]);
            await job(h.ctx, h.agent.id, { id: `j-${h.agent.id}`, ...over });
            expect([over, (await ask(h)).action]).toEqual([over, waits ? "none" : "remind"]);
        }
    });

    test("a form opened during the task counts; one left open before it does not", async () => {
        const h = await setup([], ["a"]);
        const started = Number((await h.plan()).tasks[0].startedAt);
        await input(h.ctx, h.agent.id, "old", started - 86_400_000);
        expect((await ask(h)).action).toBe("remind");
        await input(h.ctx, h.agent.id, "new", started + 1);
        expect(await ask(h)).toEqual({ action: "none", why: "waiting", waitingOn: "input" });
    });

    test("a helper counts while it is alive, not while it only says 'working'", async () => {
        const h = await setup([], ["a"]);
        const child = await h.ctx.fns.agent.start({ model: "mock:test" });
        const set = (runState: string, status: string) => h.ctx.fns.procs.db.run({
            sql: "UPDATE agents SET parent_id = ?, visibility = 'team', run_state = ?, next_run_at = NULL, scratchpad = ? WHERE id = ?",
            params: [h.agent.id, runState, JSON.stringify({ delegation: { status } }), child.id],
        });
        await set("idle", "working");       // died long ago, never reported
        expect((await ask(h)).action).toBe("remind");
        await set("running", "working");
        expect(await ask(h)).toEqual({ action: "none", why: "waiting", waitingOn: "helper" });
        await set("running", "ready");      // an ordinary child chat, or a helper that already answered
        expect((await ask(h)).action).toBe("remind");
    });
});
