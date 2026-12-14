// Synthetic only: a fake bridge on a random loopback port and stub ctx. No real Apple data.
import { afterAll, beforeAll, expect, test } from "bun:test";
import request from "./request";
import recentMessages from "./recentMessages";
import codes from "./codes";
import resolveContacts from "./resolveContacts";
import searchMessages from "./searchMessages";
import calls from "./calls";

const TOKEN = "test-token-synthetic";
let server: ReturnType<typeof Bun.serve>;
const seen: URL[] = [];
let tokenValue: string | null = TOKEN;

const ctx = {
    fns: {
        settings: { getString: async () => `http://127.0.0.1:${server.port}` },
        secrets: { get: async () => tokenValue },
        apple: { request: (o: any) => request(ctx, null, o) },
    },
} as unknown as Context;

beforeAll(() => {
    server = Bun.serve({
        port: 0, hostname: "127.0.0.1",
        fetch(req) {
            const url = new URL(req.url); seen.push(url);
            if (req.headers.get("authorization") !== `Bearer ${TOKEN}`) return Response.json({ error: "unauthorized" }, { status: 401 });
            if (url.pathname === "/messages/codes") return Response.json({ since: "x", count: 1, codes: [{ code: "123456", sender: "+10000000000", senderName: "Test Bank", at: "2020-01-01T00:00:00.000Z", atLocal: "2020-01-01 00:00:00", service: "SMS", text: "Your code is 123456" }] });
            if (url.pathname === "/calls") return Response.json({ error: "Full Disk Access is not granted", status: "no-fda" }, { status: 503 });
            return Response.json({ path: url.pathname, query: Object.fromEntries(url.searchParams) });
        },
    });
});
afterAll(() => server.stop(true));

test("request sends the bearer token and drops empty query values", async () => {
    const r = await recentMessages(ctx, null, { since: "2d", limit: 5, handle: "" });
    expect(r as any).toEqual({ path: "/messages/recent", query: { since: "2d", limit: "5" } });
});

test("fromMe=false is forwarded only when explicitly false", async () => {
    expect(((await recentMessages(ctx, null, { fromMe: false })) as any).query).toEqual({ fromMe: "false" });
    expect(((await recentMessages(ctx, null, { fromMe: true })) as any).query).toEqual({});
});

test("codes returns the bridge payload", async () => {
    const r = await codes(ctx, null, {});
    expect(r.codes[0]!.code).toBe("123456");
});

test("resolveContacts joins handles and short-circuits on empty input", async () => {
    const before = seen.length;
    expect(await resolveContacts(ctx, null, { handles: [" ", ""] })).toEqual({ names: {} });
    expect(seen.length).toBe(before);
    const r: any = await resolveContacts(ctx, null, { handles: ["+1 000", "a@example.com"] });
    expect(r.query.handles).toBe("+1 000,a@example.com");
});

test("searchMessages requires q", async () => {
    await expect(searchMessages(ctx, null, { q: "  " })).rejects.toThrow("q is required");
});

test("bridge source errors surface status and an FDA hint", async () => {
    await expect(calls(ctx, null, {})).rejects.toThrow(/no-fda.*Full Disk Access/);
});

test("missing token and bad paths are refused without a request", async () => {
    tokenValue = null;
    await expect(request(ctx, null, { path: "/health" })).rejects.toThrow("token");
    tokenValue = TOKEN;
    await expect(request(ctx, null, { path: "/../etc" })).rejects.toThrow("bad path");
});
