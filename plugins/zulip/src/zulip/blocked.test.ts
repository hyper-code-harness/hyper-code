import { describe, expect, test } from "bun:test";
import blocked from "./blocked";

const STREAMS = [
    { stream_id: 614, name: "Example | Security", description: "" },
    { stream_id: 141, name: "Example Clinic | AB", description: "support" },
    { stream_id: 700, name: "Acme | CONFIDENTIAL", description: "" },
    { stream_id: 701, name: "Beta | AP", description: "Confidential: legal only" },
];

function mkCtx(settings: Record<string, unknown>, streams: any[] | null = STREAMS) {
    let apiCalls = 0;
    const ctx: any = {
        env: {}, state: {},
        fns: {
            settings: { get: async (o: any) => settings[o.key] },
            zulip: { api: async (o: any) => {
                apiCalls++;
                if (streams) ctx.state.zulip = { ...(ctx.state.zulip ?? {}), streams: { [o.instance]: { at: Date.now(), list: streams } } };
                return { result: "success" };
            } },
        },
    };
    return { ctx, calls: () => apiCalls };
}

const STOP = [{ instance: "connect", streamId: 614, topic: "Closed topic" }];

describe("zulip.blocked", () => {
    test("stop-list topic is blocked by stream id, case and ✔ ignored; other topics of the channel stay open", async () => {
        const { ctx } = mkCtx({ blocklist: STOP });
        const r = await blocked(ctx, null, { instance: "connect", items: [
            { streamId: 614, topic: "Closed topic" },
            { channel: "example | security", topic: "✔ closed TOPIC" },
            { streamId: 614, topic: "other topic" },
            { streamId: 614 },
        ] });
        expect(r.map(x => x.blocked)).toEqual([true, true, false, false]);
    });

    test("stop-list applies only to its instance", async () => {
        const { ctx } = mkCtx({ blocklist: STOP });
        const [r] = await blocked(ctx, null, { instance: "hs", items: [{ streamId: 614, topic: "Closed topic" }] });
        expect(r!.blocked).toBe(false);
    });

    test("an entry without topic blocks the whole channel", async () => {
        const { ctx } = mkCtx({ blocklist: [{ instance: "connect", channel: "Example Clinic | AB" }] });
        const r = await blocked(ctx, null, { instance: "connect", items: [{ streamId: 141 }, { streamId: 141, topic: "any" }] });
        expect(r.map(x => x.blocked)).toEqual([true, true]);
    });

    test("marker word in channel name, channel description or topic name, any case", async () => {
        const { ctx } = mkCtx({ blocklist: [] });
        const r = await blocked(ctx, null, { instance: "connect", items: [
            { streamId: 700, topic: "hello" },
            { streamId: 701 },
            { streamId: 141, topic: "Migration plan (Confidential)" },
            { streamId: 141, topic: "Migration plan" },
        ] });
        expect(r.map(x => x.blocked)).toEqual([true, true, true, false]);
    });

    test("topic check needs no channel list", async () => {
        const { ctx, calls } = mkCtx({});
        const [r] = await blocked(ctx, null, { instance: "connect", items: [{ topic: "CONFIDENTIAL deal" }] });
        expect(r!.blocked).toBe(true);
        expect(calls()).toBe(0);
    });

    test("fails closed when the channel list cannot be read or the stop-list is broken", async () => {
        const { ctx } = mkCtx({}, null);
        await expect(blocked(ctx, null, { instance: "connect", items: [{ streamId: 1 }] })).rejects.toThrow(/unavailable/);
        const bad = mkCtx({ blocklist: "{not json" }).ctx;
        await expect(blocked(bad, null, { instance: "connect", items: [{ topic: "x" }] })).rejects.toThrow(/not valid JSON/);
    });
});
