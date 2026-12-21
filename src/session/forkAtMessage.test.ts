import { describe, expect, test } from "bun:test";
import { SQL } from "bun";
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
        // Sub-fork preserves ancestor branch switcher at idx 0 (2/3) without duplicating branch #2 into a 4th slot.
        const nestedBranches = await ctx.fns.session.messageBranches({ agentId: nestedFork.agent.id });
        expect(nestedBranches[0]).toMatchObject({
            groupId: f2.groupId,
            current: 2,
            total: 3,
            prevAgentId: b1.id,
            nextAgentId: b3Id,
        });
        expect((await ctx.fns.session.messageBranches({ agentId: b1.id }))[0]).toMatchObject({
            current: 1,
            total: 3,
            prevAgentId: null,
            nextAgentId: b2Id,
        });

        // Rendering the sub-fork displays both the ancestor switcher (2/3) and its own switcher (2/2).
        const nestedHtml = await ctx.fns.agent.renderEventsHtml({
            events: await ctx.fns.session.getEvents({ id: nestedFork.agent.id }),
            agentId: nestedFork.agent.id,
        });
        expect(nestedHtml).toContain(">2 / 3<");
        expect(nestedHtml).toContain(">2 / 2<");

        // Editing ancestor idx 0 from the sub-fork appends ordinal 4 to the same group.
        const f4 = await ctx.fns.session.forkAtMessage({ id: nestedFork.agent.id, idx: 0, text: "Prompt D", debounceMs: 0 });
        expect(f4.groupId).toBe(f2.groupId);
        expect((await ctx.fns.session.messageBranches({ agentId: f4.agent.id }))[0]).toMatchObject({
            groupId: f2.groupId,
            current: 4,
            total: 4,
            prevAgentId: b3Id,
            nextAgentId: null,
        });

        // Archiving b2 promotes active sub-fork nestedFork as the ordinal 2 representative for b1.
        await ctx.fns.session.archive({ id: b2Id });
        expect((await ctx.fns.session.messageBranches({ agentId: b1.id }))[0]).toMatchObject({
            current: 1,
            total: 4,
            nextAgentId: nestedFork.agent.id,
        });
    });

    test("rejects /selfcompact slash command without creating orphan agents or -1 branch rows", async () => {
        const ctx: any = await mkTestCtx();
        const a = await ctx.fns.agent.start({ model: "mock:test", title: "Slash guard" });
        await ctx.fns.session.appendUserMessage({ id: a.id, text: "Hello" });

        const beforeAgents = (await ctx.fns.procs.db.select({ sql: "SELECT id FROM agents" })) as any[];
        await expect(ctx.fns.session.forkAtMessage({ id: a.id, idx: 0, text: "/selfcompact on" }))
            .rejects.toMatchObject({ code: "bad_input", reason: "unsupported_command" });
        await expect(ctx.fns.session.forkAtMessage({ id: a.id, idx: 0, text: "  /selfcompact  " }))
            .rejects.toMatchObject({ code: "bad_input", reason: "unsupported_command" });

        const afterAgents = (await ctx.fns.procs.db.select({ sql: "SELECT id FROM agents" })) as any[];
        expect(afterAgents.length).toBe(beforeAgents.length);
        const badRows = await ctx.fns.procs.db.select({
            sql: "SELECT * FROM message_branches WHERE message_idx < 0",
        });
        expect(badRows).toEqual([]);
    });

    test("clears stale sentAt on cloned plan task attachments discarded by truncation while preserving inherited ones", async () => {
        const ctx: any = await mkTestCtx();
        const source = await ctx.fns.agent.start({ model: "mock:test", title: "Plan attachments" });
        await ctx.fns.session.appendUserMessage({ id: source.id, text: "Start" });
        await ctx.fns.session.appendMessage({
            id: source.id,
            message: {
                role: "user",
                content: [
                    { type: "text", text: "Early task file" },
                    { type: "document_ref", attachmentId: "att-early", fileName: "early.txt", mimeType: "text/plain", size: 12 },
                ],
                message_type: "plan_attachments",
                excluded_from_cursor: true,
            },
        });
        const m2 = await ctx.fns.session.appendUserMessage({ id: source.id, text: "Second prompt" });
        expect(m2.idx).toBe(2);
        await ctx.fns.session.appendMessage({
            id: source.id,
            message: {
                role: "user",
                content: [
                    { type: "text", text: "Late task file" },
                    { type: "document_ref", attachmentId: "att-late", fileName: "late.txt", mimeType: "text/plain", size: 24 },
                ],
                message_type: "plan_attachments",
                excluded_from_cursor: true,
            },
        });
        source.scratchpad = {
            plan: {
                tasks: [
                    {
                        id: "t1",
                        title: "Work",
                        attachments: [
                            { attachmentId: "att-early", fileName: "early.txt", sentAt: 1000 },
                            { attachmentId: "att-late", fileName: "late.txt", sentAt: 2000 },
                        ],
                    },
                ],
            },
        };
        await ctx.fns.session.save({ agent: source });

        const forked = await ctx.fns.session.forkAtMessage({ id: source.id, idx: 2, text: "Edited second", debounceMs: 0 });
        expect(forked.agent.scratchpad.plan.tasks[0].attachments[0].sentAt).toBe(1000);
        expect(forked.agent.scratchpad.plan.tasks[0].attachments[1].sentAt).toBeUndefined();

        delete (ctx.state as any).agent?.[forked.agent.id];
        const reloaded = await ctx.fns.session.load({ id: forked.agent.id });
        expect(reloaded!.scratchpad.plan.tasks[0].attachments[0].sentAt).toBe(1000);
        expect(reloaded!.scratchpad.plan.tasks[0].attachments[1].sentAt).toBeUndefined();
    });

    test("serializes concurrent fork requests on the same unbranched message without PK collisions or duplicate ordinals", async () => {
        const ctx: any = await mkTestCtx();
        const pool = new SQL(ctx.fns.procs.db.url({}), { max: 4, prepare: false });
        const prevSql = ctx.state.procs.db?.sql;
        ctx.state.procs.db = { ...(ctx.state.procs.db ?? {}), sql: pool };
        try {
            const source = await ctx.fns.agent.start({ model: "mock:test", title: "Concurrent forks" });
            await ctx.fns.session.appendUserMessage({ id: source.id, text: "Original" });
            await ctx.fns.session.appendAssistantMessage({ id: source.id, msg: { content: "Answer" } });

            const results = await Promise.all([
                ctx.fns.session.forkAtMessage({ id: source.id, idx: 0, text: "Edit 1", debounceMs: 0 }),
                ctx.fns.session.forkAtMessage({ id: source.id, idx: 0, text: "Edit 2", debounceMs: 0 }),
                ctx.fns.session.forkAtMessage({ id: source.id, idx: 0, text: "Edit 3", debounceMs: 0 }),
            ]);

            const groupIds = new Set(results.map(r => r.groupId));
            expect(groupIds.size).toBe(1);
            const [groupId] = [...groupIds];

            const rows = (await ctx.fns.procs.db.select({
                sql: "SELECT agent_id, message_idx, ordinal FROM message_branches WHERE group_id = ? ORDER BY ordinal ASC",
                params: [groupId],
            })) as Array<{ agent_id: string; message_idx: number; ordinal: number }>;
            expect(rows.map(r => Number(r.ordinal))).toEqual([1, 2, 3, 4]);
            expect(rows[0]!.agent_id).toBe(source.id);

            const branches = await ctx.fns.session.messageBranches({ agentId: source.id });
            expect(branches[0]?.total).toBe(4);
            expect(branches[0]?.current).toBe(1);
        } finally {
            ctx.state.procs.db = { ...(ctx.state.procs.db ?? {}), sql: prevSql };
            await pool.close();
        }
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
