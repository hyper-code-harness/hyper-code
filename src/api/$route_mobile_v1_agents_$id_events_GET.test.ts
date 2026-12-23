import { describe, expect, test } from "bun:test";
import route from "./$route_mobile_v1_agents_$id_events_GET";

describe("GET /api/mobile/v1/agents/:id/events", () => {
    test("filters service events, returns mobile fields, and initially requests the newest page", async () => {
        let eventOpts: any;
        const ctx: any = { state: { agent: { ab: { scratchpad: { mobileStream: { text: "live", revision: 3, startedAt: 9 } } } } }, fns: {
            auth: { author: async () => null },
            markdown: { render: async ({ source }: any) => `<p>${source}</p>` },
            agent: { renderSession: async () => ({}), answerHtml: async ({ event }: any) => event.terminal ? event.html : `<p>${event.text}</p>` },
            mentions: { parse: async ({ text }: any) => text.includes("@anna") ? ["anna"] : [] },
            procs: { db: { select: async ({ sql }: any) => sql.includes("SELECT 1") ? [{ exists: 1 }] : sql.includes("workspace_dir") ? [{ workspace_dir: "/w" }] : [{ run_state: "running", next_run_at: null, last_error: null }] } },
            session: {
                getEvents: async (opts: any) => { eventOpts = opts; return [{ idx: 1, ts: 10, type: "wake_up", reason: "x" }, { idx: 2, ts: 11, type: "assistant", text: "hello @anna", usage: { tokens: 1 } }]; },
                getMaxEventIdx: async () => 2,
            },
        } };
        const response = await route(ctx, null, { req: new Request("http://localhost/api/mobile/v1/agents/ab/events?limit=10"), params: { id: "ab" } });
        expect(eventOpts).toMatchObject({ id: "ab", beforeIdx: 3, limit: 10 });
        expect(await response.json()).toMatchObject({ version: 1, agentId: "ab", nextAfter: 3, isRunning: true, partial: { text: "live", revision: 3, startedAt: 9 }, events: [{ idx: 2, type: "assistant", text: "hello @anna", mentions: ["anna"], html: "<p>hello @anna</p>" }] });
    });

    test("includes resolved authors for multiuser messages", async () => {
        const ctx: any = { state: {}, fns: {
            auth: { author: async ({ userId }: any) => ({ id: userId, name: "Alice", initials: "A", hue: 42, picture: "https://example.com/alice.jpg" }) },
            markdown: { render: async ({ source }: any) => `<p>${source}</p>` },
            agent: { renderSession: async () => ({}), answerHtml: async ({ event }: any) => event.terminal ? event.html : `<p>${event.text}</p>` },
            mentions: { parse: async () => [] },
            procs: { db: { select: async ({ sql }: any) => sql.includes("SELECT 1") ? [{ exists: 1 }] : sql.includes("workspace_dir") ? [{ workspace_dir: "/w" }] : [{ run_state: "idle", next_run_at: null, last_error: null }] } },
            session: {
                getEvents: async () => [{ idx: 1, ts: 10, type: "user", text: "hello", actor: "u1" }],
                getMaxEventIdx: async () => 1,
            },
        } };
        const response = await route(ctx, null, { req: new Request("http://localhost/api/mobile/v1/agents/ab/events"), params: { id: "ab" } });
        expect(await response.json()).toMatchObject({ events: [{ type: "user", author: { id: "u1", name: "Alice", initials: "A", hue: 42 } }] });
    });

    test("aroundMessageIdx opens the page centred on the mention's message and says where to scroll", async () => {
        let eventOpts: any;
        const ctx: any = { state: {}, fns: {
            auth: { author: async () => null },
            markdown: { render: async ({ source }: any) => `<p>${source}</p>` },
            agent: { renderSession: async () => ({}), answerHtml: async ({ event }: any) => event.terminal ? event.html : `<p>${event.text}</p>` },
            mentions: { parse: async () => ["nik"] },
            procs: { db: { select: async ({ sql, params }: any) => sql.includes("SELECT 1") ? [{ exists: 1 }]
                : sql.includes("->>'messageIdx'") ? (expect(params[1]).toBe("12"), [{ idx: 41 }])
                : [{ run_state: "idle", next_run_at: null, last_error: null }] } },
            session: {
                getEvents: async (opts: any) => { eventOpts = opts; return [{ idx: 31, ts: 1, type: "user", text: "q" }, { idx: 41, ts: 2, type: "assistant", text: "@nik глянь", messageIdx: 12 }, { idx: 50, ts: 3, type: "assistant", text: "x" }]; },
                getMaxEventIdx: async () => 90,
            },
        } };
        const res = await route(ctx, null, { req: new Request("http://localhost/api/mobile/v1/agents/ab/events?aroundMessageIdx=12&limit=20"), params: { id: "ab" } });
        expect(eventOpts).toMatchObject({ id: "ab", fromIdx: 31, limit: 20 });
        expect(await res.json()).toMatchObject({ targetEventIdx: 41, hasNewer: true, nextAfter: 51 });
    });

    test("aroundMessageIdx for a message with no event falls back to the newest page", async () => {
        let eventOpts: any;
        const ctx: any = { state: {}, fns: {
            auth: { author: async () => null }, mentions: { parse: async () => [] },
            procs: { db: { select: async ({ sql }: any) => sql.includes("SELECT 1") ? [{ exists: 1 }] : sql.includes("workspace_dir") ? [{ workspace_dir: "/w" }] : sql.includes("->>'messageIdx'") ? [] : [{ run_state: "idle" }] } },
            session: { getEvents: async (opts: any) => { eventOpts = opts; return []; }, getMaxEventIdx: async () => 9 },
        } };
        const res = await route(ctx, null, { req: new Request("http://localhost/api/mobile/v1/agents/ab/events?aroundMessageIdx=5"), params: { id: "ab" } });
        expect(eventOpts).toMatchObject({ beforeIdx: 10 });
        expect(await res.json()).toMatchObject({ targetEventIdx: null, hasNewer: false, nextAfter: 10 });
    });

    test("sends canvas chips only to a client that asks for them", async () => {
        const ctx: any = { state: {}, fns: {
            auth: { author: async () => null },
            agent: { renderSession: async () => ({}), answerHtml: async () => "" },
            mentions: { parse: async () => [] },
            procs: { db: { select: async ({ sql }: any) => sql.includes("SELECT 1") ? [{ exists: 1 }] : [{ run_state: "idle", next_run_at: null, last_error: null }] } },
            session: {
                getEvents: async () => [{ idx: 1, ts: 10, type: "canvas_shown", itemId: 7, kind: "view", title: "Plan" }],
                getMaxEventIdx: async () => 1,
            },
        } };
        const ask = async (query: string) => ((await (await route(ctx, null, { req: new Request(`http://localhost/api/mobile/v1/agents/ab/events${query}`), params: { id: "ab" } })).json()) as any).events;
        expect(await ask("")).toEqual([]);
        expect(await ask("?canvas=1")).toMatchObject([{ idx: 1, type: "canvas_shown", canvas: { itemId: 7, kind: "view", title: "Plan" } }]);
    });
});
