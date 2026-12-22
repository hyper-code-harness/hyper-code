import { describe, expect, test } from "bun:test";
import renderSleepContextHtml from "./renderSleepContextHtml";
import renderEventHtml from "./renderEventHtml";
import renderEventsHtml from "./renderEventsHtml";
import { renderCtx } from "../ui/testRender.entry";

const kit = await renderCtx();

describe("renderSleepContextHtml", () => {
    test("shows synthetic consolidation and only the visible real tail", async () => {
        const errors: string[] = [];
        const ctx: any = { fns: { agent: {}, procs: { ui: { escape: ({ text }: any) => String(text), button: (o: any) => `<button>${o.html ?? ""}</button>` }, log: { warn: (o: any) => errors.push(o.msg) } }, w: kit.fns.w } };
        ctx.fns.agent.renderEventHtml = (opts: any) => renderEventHtml(ctx, null, opts);
        ctx.fns.agent.renderEventsHtml = (opts: any) => renderEventsHtml(ctx, null, opts);
        ctx.fns.agent.normalizeSleepContext = ({ sleepContext }: any) => sleepContext;
        ctx.fns.agent.getSleepGeneration = ({ sleepContext }: any) => sleepContext.generations.find((x: any) => x.revision === sleepContext.activeRevision);
        // Root chat: context history is its own rows, positions equal idx.
        ctx.fns.agent.contextHistory = async () => ({ messages: Array.from({ length: 10 }, (_, idx) => ({ role: "user", idx })), inherited: 0, ownRows: 10 });
        ctx.fns.agent.compactTail = ({ generation }: any) => ({ start: generation.tailStart, legacy: false });
        ctx.fns.agent.answerHtml = async ({ event }: any) => `<p>${event.text}</p>`;
        const html = await renderSleepContextHtml(ctx, null, {
            agentId: "a1",
            sleepContext: {
                mode: "compact", activeRevision: 1, draftRevision: null,
                generations: [{ revision: 1, sourceOffset: 10, tailStart: 7,
                  contextMessages: [{ role: "user", content: "# Consolidated session\n\nkept fact", message_type: "consolidated_session" }] }],
            },
            events: [
                // An old /btw card before the last pre-tail message stays hidden with that part of the chat.
                { idx: 0, type: "btw", sideId: "s0", question: "old aside", status: "done", answer: "old answer" },
                { idx: 1, type: "user", text: "hidden old", messageIdx: 2 },
                { idx: 2, type: "user", text: "visible recent", messageIdx: 7 },
                // A /btw answer belongs to no message: shown to the person, never sent to the model.
                { idx: 3, type: "btw", sideId: "s1", question: "aside question", status: "done", answer: "aside answer" },
            ],
        });
        expect(html).toContain("aside question");
        expect(html).not.toContain("old aside");
        expect(html).toContain("Compact context active");
        expect(html).toContain("kept fact");
        expect(html).toContain("visible recent");
        expect(html).not.toContain("hidden old");
        expect(errors).toEqual([]);   // every event rendered, none fell back to an error card
        expect(html).not.toContain(`hx-vals='{\"idx\":\"0\"`);
    });

    test("cards after the tail began stay visible even when the loaded window holds only cards", async () => {
        const ctx: any = { fns: { agent: {}, procs: { ui: { escape: ({ text }: any) => String(text), button: (o: any) => `<button>${o.html ?? ""}</button>` }, log: { warn: () => {} },
            // The whole chat: the last event of a pre-tail message is idx 40, the window starts at 50.
            db: { select: async ({ params }: any) => params[1] === 7 ? [{ b: 40 }] : [{ b: null }] } }, w: kit.fns.w } };
        ctx.fns.agent.renderEventHtml = (opts: any) => renderEventHtml(ctx, null, opts);
        ctx.fns.agent.renderEventsHtml = (opts: any) => renderEventsHtml(ctx, null, opts);
        ctx.fns.agent.normalizeSleepContext = ({ sleepContext }: any) => sleepContext;
        ctx.fns.agent.getSleepGeneration = ({ sleepContext }: any) => sleepContext.generations[0];
        ctx.fns.agent.contextHistory = async () => ({ messages: Array.from({ length: 10 }, (_, idx) => ({ role: "user", idx })), inherited: 0, ownRows: 10 });
        ctx.fns.agent.compactTail = ({ generation }: any) => ({ start: generation.tailStart, legacy: false });
        ctx.fns.agent.answerHtml = async ({ event }: any) => `<p>${event.text}</p>`;
        const html = await renderSleepContextHtml(ctx, null, {
            agentId: "a1",
            sleepContext: { mode: "compact", activeRevision: 1, draftRevision: null, generations: [{ revision: 1, sourceOffset: 10, tailStart: 7, contextMessages: [{ role: "user", content: "kept" }] }] },
            events: [
                { idx: 50, type: "btw", sideId: "s1", question: "first aside", status: "done", answer: "a1" },
                { idx: 51, type: "btw", sideId: "s2", question: "second aside", status: "done", answer: "a2" },
            ],
        });
        expect(html).toContain("first aside");
        expect(html).toContain("second aside");
    });

    test("renders nothing when compact context is inactive", async () => {
        const ctx: any = { fns: { agent: { normalizeSleepContext: ({ sleepContext }: any) => sleepContext, getSleepGeneration: () => null } } };
        const html = await renderSleepContextHtml(ctx, null, { agentId: "a1", sleepContext: { mode: "full", activeRevision: null, draftRevision: null, generations: [] }, events: [] });
        expect(html).toBe("");
    });
});
