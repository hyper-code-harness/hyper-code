// Synthetic only: a fake bridge on a random loopback port and stub ctx. No real Apple data.
import { afterAll, beforeAll, expect, test } from "bun:test";
import request from "./request";
import recentMessages from "./recentMessages";
import codes from "./codes";
import resolveContacts from "./resolveContacts";
import searchMessages from "./searchMessages";
import calls from "./calls";
import sendMessage from "./sendMessage";
import createReminder from "./createReminder";
import completeReminder from "./completeReminder";
import createCalendarEvent from "./createCalendarEvent";
import createNote from "./createNote";

const TOKEN = "test-token-synthetic";
let server: ReturnType<typeof Bun.serve>;
const seen: URL[] = [];
const scripts: Array<{ script: string; args: string[] }> = [];
let tokenValue: string | null = TOKEN;
let sendWithoutConfirm = false;

const ctx = {
    fns: {
        settings: {
            getString: async () => `http://127.0.0.1:${server.port}`,
            get: async (o: { key: string }) => (o.key === "sendWithoutConfirm" ? sendWithoutConfirm : undefined),
        },
        secrets: { get: async () => tokenValue },
        apple: {
            request: (o: any) => request(ctx, null, o),
            osascript: async (o: { script: string; args?: string[] }) => {
                scripts.push({ script: o.script, args: o.args ?? [] });
                return { stdout: o.args?.[2] === "SMS" ? "SMS" : o.args?.[0] === "Home" ? "Home" : "iMessage" };
            },
        },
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

test("sendMessage enforces confirmation unless apple.sendWithoutConfirm is enabled", async () => {
    await expect(sendMessage(ctx, null, { to: " ", text: "hi", confirmed: true })).rejects.toThrow("to is required");
    await expect(sendMessage(ctx, null, { to: "+1000", text: "", confirmed: true })).rejects.toThrow("text is required");
    sendWithoutConfirm = false;
    await expect(sendMessage(ctx, null, { to: "+10000000001", text: "Hello" })).rejects.toThrow("confirmation required");
    scripts.length = 0;
    const r = await sendMessage(ctx, null, { to: "+10000000001", text: "Hello", service: "SMS", confirmed: true });
    expect(r).toEqual({ sent: true, to: "+10000000001", service: "SMS" });
    expect(scripts[0]!.args).toEqual(["+10000000001", "Hello", "SMS"]);
    sendWithoutConfirm = true;
    const r2 = await sendMessage(ctx, null, { to: "+10000000001", text: "Direct" });
    expect(r2.sent).toBe(true);
    sendWithoutConfirm = false;
});

test("createReminder and completeReminder validate and pass argv cleanly", async () => {
    await expect(createReminder(ctx, null, { title: " " })).rejects.toThrow("title is required");
    await expect(createReminder(ctx, null, { title: "Milk", due: "not-a-date" })).rejects.toThrow("invalid due");
    scripts.length = 0;
    const r = await createReminder(ctx, null, { title: "Buy milk", list: "Groceries", due: "2026-12-20T09:30:00", priority: 1 });
    expect(r.created).toBe(true);
    expect(scripts[0]!.args.slice(0, 7)).toEqual(["Buy milk", "Groceries", "", "1", "2026", "12", "20"]);
    await expect(completeReminder(ctx, null, { title: "" })).rejects.toThrow("title is required");
    const c = await completeReminder(ctx, null, { title: "Buy milk", list: "Groceries" });
    expect(c.completed).toBe(true);
});

test("createCalendarEvent validates dates and defaults end to +1h", async () => {
    await expect(createCalendarEvent(ctx, null, { calendar: "", title: "X", start: "2026-12-20T10:00:00Z" })).rejects.toThrow("calendar is required");
    await expect(createCalendarEvent(ctx, null, { calendar: "Home", title: "X", start: "2026-12-20T10:00:00Z", end: "2026-12-20T09:00:00Z" })).rejects.toThrow("after start");
    const ev = await createCalendarEvent(ctx, null, { calendar: "Home", title: "Dentist", start: "2026-12-20T10:00:00.000Z" });
    expect(ev).toEqual({ created: true, calendar: "Home", title: "Dentist", start: "2026-12-20T10:00:00.000Z", end: "2026-12-20T11:00:00.000Z" });
});

test("createNote escapes HTML and defaults folder to Notes", async () => {
    await expect(createNote(ctx, null, { title: " ", body: "x" })).rejects.toThrow("title is required");
    scripts.length = 0;
    const n = await createNote(ctx, null, { title: "A & B", body: "<tag>\nline2" });
    expect(n.created).toBe(true);
    expect(scripts[0]!.args).toEqual(["Notes", "<h1>A &amp; B</h1><div>&lt;tag&gt;<br>line2</div>"]);
});
