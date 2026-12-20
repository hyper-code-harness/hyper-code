import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

async function addAssistantTurn(ctx: any, id: string, text: string) {
    const msg = await ctx.fns.session.appendAssistantMessage({ id, msg: { content: text } });
    await ctx.fns.session.appendAssistantEvent({ id, payload: { text, messageIdx: msg.idx } });
    return msg;
}

describe("session.forkAtMessage & messageBranches", () => {
    test("clones config and strict prefix (< idx), leaves original untouched, submits edited prompt, and persists branch group across reload", async () => {
        const ctx: any = await mkTestCtx();
        const project = await ctx.fns.project.create({ slug: "forkProject", title: "Fork Project", defaultDir: "/tmp" });
        const source = await ctx.fns.agent.start({
            model: "mock:test",
            title: "Original chat",
            workspaceDir: "/tmp",
            systemPrompt: "custom system",
            tools: ["bash", "read"],
            meta: { tag: "alpha" },
            projectId: project.id,
        });
        source.reasoningEffort = "high";
        source.scratchpad = { plan: { tasks: [{ id: "t1", title: "Keep" }] }, results: { legacy: 1 }, resultSeq: 9 };
        await ctx.fns.session.save({ agent: source });

        const m0 = await ctx.fns.session.appendUserMessage({ id: source.id, text: "First question" });
        await addAssistantTurn(ctx, source.id, "**First** answer");
        const m2 = await ctx.fns.session.appendUserMessage({ id: source.id, text: "Second question" });
        await addAssistantTurn(ctx, source.id, "Second answer");
        expect(m0.idx).toBe(0);
        expect(m2.idx).toBe(2);

        const forked = await ctx.fns.session.forkAtMessage({
            id: source.id,
            idx: m2.idx,
            text: "  Revised second question  ",
            debounceMs: 0,
        });

        expect(forked.url).toBe(`/agent/${encodeURIComponent(forked.agent.id)}`);
        expect(forked.messageIdx).toBe(2);
        expect(forked.agent.id).not.toBe(source.id);

        // Reload both from DB (clearing in-memory cache) to prove durability across restarts.
        delete (ctx.state as any).agent?.[source.id];
        delete (ctx.state as any).agent?.[forked.agent.id];
        const reloadedSource = await ctx.fns.session.load({ id: source.id });
        const reloadedFork = await ctx.fns.session.load({ id: forked.agent.id });

        expect(reloadedSource).toBeTruthy();
        expect(reloadedFork).toBeTruthy();

        // Config copied cleanly, legacy scratchpad keys stripped, project preserved.
        expect(reloadedFork!.model).toBe("mock:test");
        expect(reloadedFork!.systemPrompt).toBe("custom system");
        expect(reloadedFork!.reasoningEffort).toBe("high");
        expect(reloadedFork!.tools).toEqual(["bash", "read"]);
        expect(reloadedFork!.meta).toEqual({ tag: "alpha" });
        expect(reloadedFork!.scratchpad).toEqual({ plan: { tasks: [{ id: "t1", title: "Keep" }] } });
        const projRow = (await ctx.fns.procs.db.select({ sql: "SELECT project_id FROM agents WHERE id = ?", params: [forked.agent.id] }))[0];
        expect(projRow.project_id).toBe(project.id);

        // Original session is 100% untouched.
        const sourceMsgs = await ctx.fns.session.getFullMessages({ id: source.id });
        expect(sourceMsgs.map((m: any) => [m.idx, m.role, m.content])).toEqual([
            [0, "user", "First question"],
            [1, "assistant", "**First** answer"],
            [2, "user", "Second question"],
            [3, "assistant", "Second answer"],
        ]);

        // Forked session has strict prefix (< 2) plus the edited prompt at idx 2, and NO old assistant reply.
        const forkMsgs = await ctx.fns.session.getFullMessages({ id: forked.agent.id });
        expect(forkMsgs.map((m: any) => [m.idx, m.role, m.content])).toEqual([
            [0, "user", "First question"],
            [1, "assistant", "**First** answer"],
            [2, "user", "Revised second question"],
        ]);

        // Events in forked session also match prefix + new user event.
        const forkEvents = await ctx.fns.session.getEvents({ id: forked.agent.id });
        expect(forkEvents.map((e: any) => [e.type, e.text, e.messageIdx])).toEqual([
            ["user", "First question", 0],
            ["assistant", "**First** answer", 1],
            ["user", "Revised second question", 2],
        ]);

        // Branch group metadata links both sessions in chronological order.
        const sourceBranches = await ctx.fns.session.messageBranches({ agentId: source.id });
        const forkBranches = await ctx.fns.session.messageBranches({ agentId: forked.agent.id });
        expect(sourceBranches[2]).toEqual({
            groupId: forked.groupId,
            current: 1,
            total: 2,
            prevAgentId: null,
            nextAgentId: forked.agent.id,
            branches: [
                { agentId: source.id, messageIdx: 2 },
                { agentId: forked.agent.id, messageIdx: 2 },
            ],
        });
        expect(forkBranches[2]).toEqual({
            groupId: forked.groupId,
            current: 2,
            total: 2,
            prevAgentId: source.id,
            nextAgentId: null,
            branches: [
                { agentId: source.id, messageIdx: 2 },
                { agentId: forked.agent.id, messageIdx: 2 },
            ],
        });
        expect(sourceBranches[0]).toBeUndefined();
        expect(forkBranches[0]).toBeUndefined();
    });

    test("multiple edits at the same index produce 1/3, 2/3, 3/3 in order, and nested forks at later indices stay independent", async () => {
        const ctx: any = await mkTestCtx();
        const b1 = await ctx.fns.agent.start({ model: "mock:test", title: "Branches" });
        await ctx.fns.session.appendUserMessage({ id: b1.id, text: "Prompt A" });
        await ctx.fns.session.appendAssistantMessage({ id: b1.id, msg: { content: "Reply A" } });

        // Edit from branch #1 at idx 0 -> creates branch #2.
        const f2 = await ctx.fns.session.forkAtMessage({ id: b1.id, idx: 0, text: "Prompt B", debounceMs: 0 });
        const b2Id = f2.agent.id;

        // Edit from branch #2 at idx 0 -> appends branch #3 to the SAME group.
        const f3 = await ctx.fns.session.forkAtMessage({ id: b2Id, idx: 0, text: "Prompt C", debounceMs: 0 });
        const b3Id = f3.agent.id;

        expect(f3.groupId).toBe(f2.groupId);

        const br1 = await ctx.fns.session.messageBranches({ agentId: b1.id });
        const br2 = await ctx.fns.session.messageBranches({ agentId: b2Id });
        const br3 = await ctx.fns.session.messageBranches({ agentId: b3Id });

        expect(br1[0]).toMatchObject({ current: 1, total: 3, prevAgentId: null, nextAgentId: b2Id });
        expect(br2[0]).toMatchObject({ current: 2, total: 3, prevAgentId: b1.id, nextAgentId: b3Id });
        expect(br3[0]).toMatchObject({ current: 3, total: 3, prevAgentId: b2Id, nextAgentId: null });

        // Continue branch #2 with an assistant reply and a second user message (idx 2), then fork at idx 2.
        await ctx.fns.session.appendAssistantMessage({ id: b2Id, msg: { content: "Reply B" } });
        const nestedMsg = await ctx.fns.session.appendUserMessage({ id: b2Id, text: "Follow-up 1" });
        expect(nestedMsg.idx).toBe(2);

        const nestedFork = await ctx.fns.session.forkAtMessage({ id: b2Id, idx: 2, text: "Follow-up 2", debounceMs: 0 });
        expect(nestedFork.groupId).not.toBe(f2.groupId);

        // Earlier group at idx 0 is completely unaffected (still 1/3, 2/3, 3/3).
        expect((await ctx.fns.session.messageBranches({ agentId: b1.id }))[0]).toMatchObject({ current: 1, total: 3 });
        expect((await ctx.fns.session.messageBranches({ agentId: b2Id }))[0]).toMatchObject({ current: 2, total: 3 });
        expect((await ctx.fns.session.messageBranches({ agentId: b3Id }))[0]).toMatchObject({ current: 3, total: 3 });

        // Nested group at idx 2 links b2 and nestedFork independently (1/2 and 2/2).
        expect((await ctx.fns.session.messageBranches({ agentId: b2Id }))[2]).toMatchObject({
            groupId: nestedFork.groupId,
            current: 1,
            total: 2,
            prevAgentId: null,
            nextAgentId: nestedFork.agent.id,
        });
        expect((await ctx.fns.session.messageBranches({ agentId: nestedFork.agent.id }))[2]).toMatchObject({
            groupId: nestedFork.groupId,
            current: 2,
            total: 2,
            prevAgentId: b2Id,
            nextAgentId: null,
        });
        // Nested fork does not duplicate branch #2 into the earlier idx 0 group.
        expect((await ctx.fns.session.messageBranches({ agentId: nestedFork.agent.id }))[0]).toBeUndefined();
    });

    test("validates input errors and hides archived sibling branches", async () => {
        const ctx: any = await mkTestCtx();
        const a = await ctx.fns.agent.start({ model: "mock:test", title: "Validation" });
        await ctx.fns.session.appendUserMessage({ id: a.id, text: "Hello" });
        await ctx.fns.session.appendAssistantMessage({ id: a.id, msg: { content: "Hi" } });

        await expect(ctx.fns.session.forkAtMessage({ id: a.id, idx: 0, text: "   " })).rejects.toMatchObject({ code: "bad_input" });
        await expect(ctx.fns.session.forkAtMessage({ id: a.id, idx: -1, text: "ok" })).rejects.toMatchObject({ code: "bad_input" });
        await expect(ctx.fns.session.forkAtMessage({ id: a.id, idx: 1, text: "edit assistant" })).rejects.toMatchObject({ code: "bad_input" });
        await expect(ctx.fns.session.forkAtMessage({ id: a.id, idx: 99, text: "missing msg" })).rejects.toMatchObject({ code: "not_found" });
        await expect(ctx.fns.session.forkAtMessage({ id: "missing-agent", idx: 0, text: "ok" })).rejects.toMatchObject({ code: "not_found" });

        const b = await ctx.fns.session.forkAtMessage({ id: a.id, idx: 0, text: "Hello v2", debounceMs: 0 });
        expect((await ctx.fns.session.messageBranches({ agentId: a.id }))[0]?.total).toBe(2);

        // Archiving the sibling removes it from active branches so the switcher disappears (< 2 active).
        await ctx.fns.session.archive({ id: b.agent.id });
        expect((await ctx.fns.session.messageBranches({ agentId: a.id }))[0]).toBeUndefined();
    });

    test("renders Copy on user and assistant, Edit on user only, and branch switcher only when total >= 2", async () => {
        const ctx: any = await mkTestCtx();
        const a = await ctx.fns.agent.start({ model: "mock:test", title: "Render check" });
        await ctx.fns.session.appendUserMessage({ id: a.id, text: "Question 1" });
        await addAssistantTurn(ctx, a.id, "**Markdown** `answer`");

        const beforeEvents = await ctx.fns.session.getEvents({ id: a.id });
        const beforeHtml = await ctx.fns.agent.renderEventsHtml({ events: beforeEvents, agentId: a.id });

        // Copy button appears twice (user + assistant), Edit appears once (user only).
        expect((beforeHtml.match(/data-msg-copy/g) ?? []).length).toBe(2);
        expect((beforeHtml.match(/data-msg-edit/g) ?? []).length).toBe(1);
        expect(beforeHtml).toContain(`data-fork-url="/agent/${encodeURIComponent(a.id)}/message/0/fork"`);
        expect(beforeHtml).toContain(`data-msg-source="**Markdown** \`answer\`"`);
        // No branch switcher before any fork exists.
        expect(beforeHtml).not.toContain("data-msg-branch");

        // Fork at idx 0 -> branch switcher now renders on both sessions.
        const forked = await ctx.fns.session.forkAtMessage({ id: a.id, idx: 0, text: "Question 1 edited", debounceMs: 0 });
        const origHtml = await ctx.fns.agent.renderEventsHtml({ events: await ctx.fns.session.getEvents({ id: a.id }), agentId: a.id });
        const forkHtml = await ctx.fns.agent.renderEventsHtml({ events: await ctx.fns.session.getEvents({ id: forked.agent.id }), agentId: forked.agent.id });

        expect(origHtml).toContain("data-msg-branch");
        expect(origHtml).toContain(">1 / 2<");
        expect(origHtml).toMatch(/data-branch-dir="prev"[^>]*aria-disabled="true" disabled/);
        expect(origHtml).toContain(`href="/agent/${encodeURIComponent(forked.agent.id)}" data-msg-branch-nav data-branch-dir="next"`);

        expect(forkHtml).toContain("data-msg-branch");
        expect(forkHtml).toContain(">2 / 2<");
        expect(forkHtml).toContain(`href="/agent/${encodeURIComponent(a.id)}" data-msg-branch-nav data-branch-dir="prev"`);
        expect(forkHtml).toMatch(/data-branch-dir="next"[^>]*aria-disabled="true" disabled/);
    });
});
