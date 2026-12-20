import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

describe("side chats (POST /agent/:id/side, /side, /btw, $chatcard_sides)", () => {
    test("POST /agent/:id/side forks hidden side chat inheriting parent context, opens canvas tab, and leaves parent untouched", async () => {
        const ctx: any = await mkTestCtx();
        await ctx.fns.procs.http.loadRoutes({});

        const parent = await ctx.fns.agent.start({ model: "mock:test", title: "Main chat" });
        const m0 = await ctx.fns.session.appendMessage({ id: parent.id, message: { role: "user", content: "Original question" } });
        await ctx.fns.session.appendEvent({ id: parent.id, event: { type: "user", text: "Original question", messageIdx: m0.idx } });
        const m1 = await ctx.fns.session.appendMessage({ id: parent.id, message: { role: "assistant", content: "Detailed answer about caching." } });
        await ctx.fns.session.appendEvent({ id: parent.id, event: { type: "assistant", text: "Detailed answer about caching.", messageIdx: m1.idx } });

        const res = await ctx.fns.procs.http.dispatch({
            method: "POST",
            url: `/agent/${parent.id}/side`,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ quote: "caching", messageId: `m-${m1.idx}` }),
        });
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.ok).toBe(true);
        expect(body.canvasOpen).toBe(true);
        expect(typeof body.sideAgentId).toBe("string");

        // Parent transcript is completely untouched.
        const parentMsgs = await ctx.fns.session.getMessages({ id: parent.id });
        expect(parentMsgs).toHaveLength(2);
        const parentEvents = await ctx.fns.session.getEvents({ id: parent.id });
        expect(parentEvents).toHaveLength(2);

        // Side child inherits parent context, is hidden from default nav rail and team list, and stores prefill.
        const side = await ctx.fns.session.load({ id: body.sideAgentId });
        expect(side).not.toBeNull();
        expect(side.parentId).toBe(parent.id);
        expect(side.visibility).toBe("hidden");
        expect(side.meta?.kind).toBe("side");
        expect(side.scratchpad?.side?.prefill).toBe(`> caching\n> — [#m-${m1.idx}](#m-${m1.idx})\n\n`);
        const sideFull = await ctx.fns.session.getFullMessages({ id: side.id });
        expect(sideFull.map((m: any) => m.content)).toEqual(["Original question", "Detailed answer about caching."]);

        const navList = await ctx.fns.session.list({});
        expect(navList.map((a: any) => a.id)).toContain(parent.id);
        expect(navList.map((a: any) => a.id)).not.toContain(side.id);
        const teamList = await ctx.fns.agent.team({ agent: parent });
        expect(teamList).toHaveLength(0);

        // Parent's canvas is open with an active agent.side tab pointing at the side chat.
        const canvas = await ctx.fns.canvas.get({ agentId: parent.id });
        expect(canvas.open).toBe(true);
        const tabs = await ctx.fns.canvas.list({ agentId: parent.id });
        expect(tabs).toHaveLength(1);
        expect(tabs[0].kind).toBe("agent.side");
        expect(tabs[0].args.sideAgentId).toBe(side.id);
        expect(tabs[0].active).toBe(true);

        // Reopening an existing side chat focuses its tab without creating another agent.
        const reopen = await ctx.fns.procs.http.dispatch({
            method: "POST",
            url: `/agent/${parent.id}/side`,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ sideId: side.id }),
        });
        expect(reopen.status).toBe(200);
        const reopenBody = await reopen.json();
        expect(reopenBody.sideAgentId).toBe(side.id);
        expect(await ctx.fns.agent.sides({ agentId: parent.id })).toHaveLength(1);
    });

    test("POST /agent/:id/side returns 404 for unknown parent or mismatched sideId", async () => {
        const ctx: any = await mkTestCtx();
        await ctx.fns.procs.http.loadRoutes({});
        const missing = await ctx.fns.procs.http.dispatch({
            method: "POST",
            url: "/agent/does-not-exist/side",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ quote: "hi" }),
        });
        expect(missing.status).toBe(404);

        const parent = await ctx.fns.agent.start({ model: "mock:test", title: "Owner" });
        const badSide = await ctx.fns.procs.http.dispatch({
            method: "POST",
            url: `/agent/${parent.id}/side`,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ sideId: "no-such-side" }),
        });
        expect(badSide.status).toBe(404);
    });

    test("/side <q> and /btw <q> in submitMessage branch side chats without modifying parent transcript", async () => {
        const ctx: any = await mkTestCtx();
        const parent = await ctx.fns.agent.start({ model: "mock:test", title: "Parent" });
        await ctx.fns.session.appendMessage({ id: parent.id, message: { role: "user", content: "Context turn" } });
        await ctx.fns.session.appendEvent({ id: parent.id, event: { type: "user", text: "Context turn", messageIdx: 0 } });

        const sideOut = await ctx.fns.agent.submitMessage({ agentId: parent.id, text: "/side Why did this cache miss?" });
        expect(sideOut.messageIdx).toBe(-1);
        expect(sideOut.sendAt).toBeNull();
        expect(typeof sideOut.sideAgentId).toBe("string");

        const btwOut = await ctx.fns.agent.submitMessage({ agentId: parent.id, text: "/btw Explain TTL behavior" });
        expect(btwOut.messageIdx).toBe(-1);
        expect(btwOut.sendAt).toBeNull();
        expect(typeof btwOut.sideAgentId).toBe("string");
        expect(btwOut.sideAgentId).not.toBe(sideOut.sideAgentId);

        // Parent transcript still has only the original context turn and was not scheduled.
        const parentMsgs = await ctx.fns.session.getMessages({ id: parent.id });
        expect(parentMsgs).toHaveLength(1);
        const parentRow = (await ctx.fns.procs.db.select({ sql: "SELECT next_run_at FROM agents WHERE id = ?", params: [parent.id] }))[0];
        expect(parentRow.next_run_at).toBeNull();

        // Each side chat received its question while inheriting parent context.
        const firstSideMsgs = await ctx.fns.session.getFullMessages({ id: sideOut.sideAgentId });
        expect(firstSideMsgs.map((m: any) => m.content)).toEqual(["Context turn", "Why did this cache miss?"]);
        const secondSideMsgs = await ctx.fns.session.getFullMessages({ id: btwOut.sideAgentId });
        expect(secondSideMsgs.map((m: any) => m.content)).toEqual(["Context turn", "Explain TTL behavior"]);

        // Both side chats appear in agent.sides and on the parent's canvas.
        const sides = await ctx.fns.agent.sides({ agentId: parent.id });
        expect(sides).toHaveLength(2);
        const tabs = await ctx.fns.canvas.list({ agentId: parent.id });
        expect(tabs.filter((t: any) => t.kind === "agent.side")).toHaveLength(2);
    });

    test("$chatcard_sides hides when no side chats exist and lists them once created", async () => {
        const ctx: any = await mkTestCtx();
        const parent = await ctx.fns.agent.start({ model: "mock:test", title: "Card parent" });

        const beforePanel = await ctx.fns.chat.panel({ agentId: parent.id });
        expect(beforePanel).not.toContain('data-chat-id="agent.sides"');

        const { agent: side } = await ctx.fns.agent.startSide({ id: parent.id, question: "Quick check" });
        const afterPanel = await ctx.fns.chat.panel({ agentId: parent.id });
        expect(afterPanel).toContain('data-chat-id="agent.sides"');
        expect(afterPanel).toContain("Side chats");
        expect(afterPanel).toContain(side.id);
    });
});
