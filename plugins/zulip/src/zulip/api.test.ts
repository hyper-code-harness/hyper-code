import { afterEach, describe, expect, test } from "bun:test";
import api from "./api";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

describe("zulip.api local credentials", () => {
    test("uses encrypted local credentials without bootstrap provider", async () => {
        let auth = "";
        globalThis.fetch = (async (_url: any, init: any) => {
            auth = init.headers.Authorization;
            return Response.json({ result: "success", members: [] });
        }) as any;
        const ctx: any = { env: {}, state: {}, fns: {
            zulip: { creds: async () => ["work"] },
            secrets: { get: async () => JSON.stringify({ url: "https://zulip.example", email: "me@example.com", apiKey: "secret-key" }) },
        } };
        const result = await api(ctx, null, { path: "/users", instance: "work" });
        expect(result.result).toBe("success");
        expect(auth).toBe(`Basic ${btoa("me@example.com:secret-key")}`);
    });
});

import blocked from "./blocked";

describe("zulip.api confidentiality guard", () => {
    const STREAMS = [
        { stream_id: 614, name: "Example | Security", description: "" },
        { stream_id: 141, name: "Example Clinic | AB", description: "" },
        { stream_id: 700, name: "Acme | Confidential", description: "" },
    ];
    const TOPIC = "Closed topic";
    const msg = (id: number, stream_id: number, subject: string) => ({ id, type: "stream", stream_id, display_recipient: STREAMS.find(s => s.stream_id === stream_id)!.name, subject, content: "x" });

    function mk(reply: (url: URL, init: any) => any) {
        const seen: string[] = [];
        globalThis.fetch = (async (u: any, init: any) => {
            const url = new URL(String(u)); seen.push(url.pathname);
            if (url.pathname.endsWith("/streams")) return Response.json({ result: "success", streams: STREAMS });
            return Response.json({ result: "success", ...reply(url, init) });
        }) as any;
        const ctx: any = { env: {}, state: {}, fns: {
            settings: { get: async (o: any) => o.key === "blocklist" ? [{ instance: "work", streamId: 614, topic: TOPIC }] : undefined },
            secrets: { get: async () => JSON.stringify({ url: "https://zulip.example", email: "me@example.com", apiKey: "k" }) },
        } };
        ctx.fns.zulip = {
            creds: async () => ["work"],
            api: (o: any) => api(ctx, null, o),
            blocked: (o: any) => blocked(ctx, null, o),
        };
        return { ctx, seen };
    }

    test("messages of a stop-listed topic and of a confidential channel are removed from answers", async () => {
        const { ctx } = mk(() => ({ messages: [msg(1, 614, TOPIC), msg(2, 614, "other"), msg(3, 700, "hello"), msg(4, 141, "Plan — CONFIDENTIAL"), msg(5, 141, "ok"), { id: 6, type: "private", display_recipient: [], subject: "", content: "dm" }] }));
        const r = await api(ctx, null, { instance: "work", path: "/messages", query: { anchor: "newest", num_before: "50", num_after: "0", narrow: "[]" } });
        expect(r.messages.map((m: any) => m.id)).toEqual([2, 5, 6]);
    });

    test("a request aimed at a closed topic or channel never reaches Zulip", async () => {
        const { ctx, seen } = mk(() => ({ messages: [] }));
        const narrowTopic = JSON.stringify([{ operator: "channel", operand: "Example | Security" }, { operator: "topic", operand: TOPIC }]);
        await expect(api(ctx, null, { instance: "work", path: "/messages", query: { narrow: narrowTopic } })).rejects.toThrow(/closed to Hyper/);
        await expect(api(ctx, null, { instance: "work", path: "/users/me/700/topics" })).rejects.toThrow(/closed to Hyper/);
        await expect(api(ctx, null, { instance: "work", path: "/messages", method: "POST", form: { type: "stream", to: "Example | Security", topic: TOPIC, content: "hi" } })).rejects.toThrow(/closed to Hyper/);
        expect(seen.filter(p => !p.endsWith("/streams"))).toEqual([]);
    });

    test("channel and topic lists hide closed ones; a single closed message is refused", async () => {
        const { ctx } = mk((url) => url.pathname.endsWith("/topics") ? { topics: [{ name: TOPIC, max_id: 9 }, { name: "other", max_id: 8 }] } : { message: msg(1, 614, TOPIC) });
        const s = await api(ctx, null, { instance: "work", path: "/streams" });
        expect(s.streams.map((x: any) => x.stream_id)).toEqual([614, 141]);
        const t = await api(ctx, null, { instance: "work", path: "/users/me/614/topics" });
        expect(t.topics.map((x: any) => x.name)).toEqual(["other"]);
        await expect(api(ctx, null, { instance: "work", path: "/messages/1" })).rejects.toThrow(/closed to Hyper/);
    });

    test("history, edits and reactions of a closed message are refused before the call", async () => {
        const { ctx, seen } = mk(() => ({ message: msg(1, 614, TOPIC) }));
        await expect(api(ctx, null, { instance: "work", path: "/messages/1/history" })).rejects.toThrow(/closed to Hyper/);
        await expect(api(ctx, null, { instance: "work", path: "/messages/1", method: "PATCH", form: { content: "x" } })).rejects.toThrow(/closed to Hyper/);
        await expect(api(ctx, null, { instance: "work", path: "/messages/1/reactions", method: "POST", form: { emoji_name: "ok" } })).rejects.toThrow(/closed to Hyper/);
        expect(seen.filter(p => /\/messages\/1\/|PATCH/.test(p))).toEqual([]);
    });

    test("parameters written into the path are checked too", async () => {
        const { ctx, seen } = mk(() => ({ topics: [{ name: TOPIC }, { name: "other" }], messages: [] }));
        const t = await api(ctx, null, { instance: "work", path: "/users/me/614/topics?allow_empty_topic_name=true" });
        expect(t.topics.map((x: any) => x.name)).toEqual(["other"]);
        const narrow = encodeURIComponent(JSON.stringify([{ operator: "channel", operand: 700 }]));
        await expect(api(ctx, null, { instance: "work", path: `/messages?narrow=${narrow}` })).rejects.toThrow(/closed to Hyper/);
        expect(seen.filter(p => p.endsWith("/messages"))).toEqual([]);
    });

    test("events drop closed messages; a filtered channel list is not kept as the policy's list", async () => {
        const { ctx } = mk(() => ({ events: [{ id: 1, type: "message", message: msg(1, 614, TOPIC) }, { id: 2, type: "message", message: msg(2, 141, "ok") }, { id: 3, type: "heartbeat" }] }));
        await api(ctx, null, { instance: "work", path: "/streams", query: { include_public: "false" } });
        const e = await api(ctx, null, { instance: "work", path: "/events" });
        expect(e.events.map((x: any) => x.id)).toEqual([2, 3]);
    });
});
