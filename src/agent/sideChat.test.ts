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

        // Side child inherits parent context, is hidden from default nav rail and team list, and stores quote/messageId without duplicating prefill.
        const side = await ctx.fns.session.load({ id: body.sideAgentId });
        expect(side).not.toBeNull();
        expect(side.parentId).toBe(parent.id);
        expect(side.visibility).toBe("hidden");
        expect(side.meta?.kind).toBe("side");
        expect(side.scratchpad?.side?.quote).toBe("caching");
        expect(side.scratchpad?.side?.messageId).toBe(`m-${m1.idx}`);
        expect(side.scratchpad?.side?.prefill).toBeUndefined();
        const sideColumnHtml = await ctx.fns.ui.chatColumn({ agentId: side.id });
        expect(sideColumnHtml).toContain(`data-side-prefill="&gt; caching\n&gt; — [#m-${m1.idx}](#m-${m1.idx})\n\n"`);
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

    test("caps quote at 16KB without JSONB prefill duplication and never re-injects sidePrefill once maxIdx >= 0", async () => {
        const ctx: any = await mkTestCtx();
        const parent = await ctx.fns.agent.start({ model: "mock:test", title: "Prefill parent" });
        const hugeQuote = "q".repeat(20_000);
        const { agent: side } = await ctx.fns.agent.startSide({ id: parent.id, quote: hugeQuote, messageId: "m-3" });

        const saved = await ctx.fns.session.load({ id: side.id });
        expect(saved.scratchpad?.side?.quote).toHaveLength(16_384);
        expect(saved.scratchpad?.side?.prefill).toBeUndefined();

        // With zero own events (maxIdx < 0), chatColumn derives sidePrefill on demand.
        const emptyHtml = await ctx.fns.ui.chatColumn({ agentId: side.id });
        expect(emptyHtml).toContain("data-side-prefill=");
        expect(emptyHtml).toContain("[#m-3](#m-3)");

        // Even when the tail window (limit 100) has zero `user` events (e.g. a long turn of tool/assistant events),
        // maxIdx >= 0 prevents stale sidePrefill re-injection.
        const u0 = await ctx.fns.session.appendMessage({ id: side.id, message: { role: "user", content: "First question" } });
        await ctx.fns.session.appendEvent({ id: side.id, event: { type: "user", text: "First question", messageIdx: u0.idx } });
        for (let i = 0; i < 105; i++) {
            await ctx.fns.session.appendEvent({ id: side.id, event: { type: "assistant", text: `step ${i}` } });
        }
        const tailHtml = await ctx.fns.ui.chatColumn({ agentId: side.id });
        expect(tailHtml).not.toContain("data-side-prefill=");

        // A side chat with only a non-user event (maxIdx === 0, zero user events) also suppresses sidePrefill.
        const { agent: sideNonUser } = await ctx.fns.agent.startSide({ id: parent.id, quote: "only assistant", messageId: "m-4" });
        await ctx.fns.session.appendEvent({ id: sideNonUser.id, event: { type: "assistant", text: "note" } });
        const nonUserHtml = await ctx.fns.ui.chatColumn({ agentId: sideNonUser.id });
        expect(nonUserHtml).not.toContain("data-side-prefill=");
    });

    test("side-of-side attaches to root parent canvas and sides list without nesting canvas inside side chat", async () => {
        const ctx: any = await mkTestCtx();
        await ctx.fns.procs.http.loadRoutes({});

        const root = await ctx.fns.agent.start({ model: "mock:test", title: "Root chat" });
        const r0 = await ctx.fns.session.appendMessage({ id: root.id, message: { role: "user", content: "Root turn" } });
        await ctx.fns.session.appendEvent({ id: root.id, event: { type: "user", text: "Root turn", messageIdx: r0.idx } });

        const { agent: side1 } = await ctx.fns.agent.startSide({ id: root.id, question: "First side question" });
        const { agent: side2 } = await ctx.fns.agent.startSide({ id: side1.id, quote: "First side", messageId: "m-0" });

        // side2 inherits root + side1 transcript, records root as its host parent, and attaches to root's canvas.
        const loadedSide2 = await ctx.fns.session.load({ id: side2.id });
        expect(loadedSide2.scratchpad?.side?.parentId).toBe(root.id);
        const fullMsgs = await ctx.fns.session.getFullMessages({ id: side2.id });
        expect(fullMsgs.map((m: any) => m.content)).toEqual(["Root turn", "First side question"]);

        const rootTabs = await ctx.fns.canvas.list({ agentId: root.id });
        expect(rootTabs.map((t: any) => t.args.sideAgentId)).toContain(side1.id);
        expect(rootTabs.map((t: any) => t.args.sideAgentId)).toContain(side2.id);

        // side1 itself never opens a nested canvas.
        const side1Canvas = await ctx.fns.canvas.get({ agentId: side1.id });
        expect(side1Canvas.open).toBe(false);
        expect(await ctx.fns.canvas.list({ agentId: side1.id })).toHaveLength(0);

        // root's sides list includes both side1 and side2; side1's sides list is empty.
        const rootSides = await ctx.fns.agent.sides({ agentId: root.id });
        expect(rootSides.map((s: any) => s.id)).toContain(side1.id);
        expect(rootSides.map((s: any) => s.id)).toContain(side2.id);
        expect(await ctx.fns.agent.sides({ agentId: side1.id })).toHaveLength(0);

        // Reopening side2 from root's $chatcard_sides route succeeds.
        const reopen = await ctx.fns.procs.http.dispatch({
            method: "POST",
            url: `/agent/${root.id}/side`,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ sideId: side2.id }),
        });
        expect(reopen.status).toBe(200);
        expect((await reopen.json()).sideAgentId).toBe(side2.id);
    });

    test("POST /agent/:id accepts /side and /btw commands over HTTP without modifying parent transcript", async () => {
        const ctx: any = await mkTestCtx();
        await ctx.fns.procs.http.loadRoutes({});

        const parent = await ctx.fns.agent.start({ model: "mock:test", title: "HTTP parent" });
        await ctx.fns.session.appendMessage({ id: parent.id, message: { role: "user", content: "Base context" } });

        const sideRes = await ctx.fns.procs.http.dispatch({
            method: "POST",
            url: `/agent/${parent.id}`,
            headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
            body: new URLSearchParams({ text: "/side HTTP side check" }).toString(),
        });
        expect(sideRes.status).toBe(200);
        const sideJson = await sideRes.json();
        expect(sideJson.ok).toBe(true);
        expect(sideJson.messageIdx).toBe(-1);
        expect(sideJson.sendAt).toBeNull();

        const btwRes = await ctx.fns.procs.http.dispatch({
            method: "POST",
            url: `/agent/${parent.id}`,
            headers: { "content-type": "application/x-www-form-urlencoded", "hx-request": "true" },
            body: new URLSearchParams({ text: "/btw HTTP btw check" }).toString(),
        });
        expect(btwRes.status).toBe(204);

        expect(await ctx.fns.session.getMessages({ id: parent.id })).toHaveLength(1);
        const sides = await ctx.fns.agent.sides({ agentId: parent.id });
        expect(sides).toHaveLength(2);
    });
});
