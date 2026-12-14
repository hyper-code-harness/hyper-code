// apple-bridge on synthetic databases only (test/fixture.ts) — no real messages, contacts or files.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { makeHome, noteBlob, typedstream } from "./fixture";

let home = "";
let handle: (req: Request, token: string) => Response;
const TOKEN = "t".repeat(32);

beforeAll(async () => {
    home = makeHome();
    process.env.APPLE_BRIDGE_HOME = home;
    process.env.APPLE_BRIDGE_TZ = "Europe/Lisbon";
    ({ handle } = await import("../src/main"));
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

async function get(path: string, token = TOKEN) {
    const res = handle(new Request(`http://127.0.0.1${path}`, { headers: { authorization: `Bearer ${token}` } }), TOKEN);
    return { status: res.status, body: await res.json() as any };
}

describe("decoders", () => {
    test("typedstream attributedBody, short and long", async () => {
        const { decodeAttributedBody, messageText } = await import("../src/util");
        expect(decodeAttributedBody(typedstream("hello ✓"))).toBe("hello ✓");
        const long = "x".repeat(300);
        expect(decodeAttributedBody(typedstream(long))).toBe(long);
        expect(decodeAttributedBody(new Uint8Array([1, 2, 3]))).toBeNull();
        expect(messageText(null, typedstream("a\uFFFCb"))).toBe("ab");
    });
    test("notes protobuf body", async () => {
        const { decodeNoteBody } = await import("../src/util");
        expect(decodeNoteBody(noteBlob("Title\nBody"))).toBe("Title\nBody");
        expect(decodeNoteBody(new Uint8Array([1, 2, 3, 4, 5]))).toBeNull();
    });
    test("apple time and one-time codes", async () => {
        const { fromApple, extractCode, phoneKey } = await import("../src/util");
        expect(fromApple(0)).toBeNull();
        expect(fromApple(788_918_400)!.toISOString()).toBe("2026-01-01T00:00:00.000Z");
        expect(fromApple(788_918_400n * 1_000_000_000n)!.toISOString()).toBe("2026-01-01T00:00:00.000Z");
        expect(extractCode("Your code is 123456")).toBe("123456");
        expect(extractCode("G-482913 is your Google verification code")).toBe("G-482913");
        expect(extractCode("Код подтверждения: 7731")).toBe("7731");
        expect(extractCode("Meet at 1530 tomorrow")).toBeNull();
        expect(phoneKey("+351 900 000 001")).toBe("900000001");
    });
});

describe("http", () => {
    test("token, read-only method, unknown path", async () => {
        expect((await get("/health", "wrong")).status).toBe(401);
        const post = handle(new Request("http://127.0.0.1/health", { method: "POST", headers: { authorization: `Bearer ${TOKEN}` } }), TOKEN);
        expect(post.status).toBe(405);
        expect((await get("/nope")).status).toBe(404);
    });

    test("health reports each source", async () => {
        const { body } = await get("/health");
        expect(body.sources.messages.status).toBe("ok");
        expect(body.sources.contacts.status).toBe("ok");
        expect(body.sources.photos.status).toBe("ok");
        expect(body.sources.voicememos.status).toBe("ok");
        expect(body.sources.screentime.status).toBe("not-available");
        expect(body.sources.mail.status).toBe("not-used");
        expect(body.sources.findmy.status).toBe("not-available");
    });

    test("messages: recent resolves names, decodes attributedBody, skips tapbacks", async () => {
        const { body } = await get("/messages/recent?since=1d");
        expect(body.count).toBe(4);
        const texts = body.messages.map((m: any) => m.text);
        expect(texts).toContain("Body only text about pineapples");
        expect(texts.some((t: string) => t.startsWith("Liked"))).toBe(false);
        const m = body.messages.find((x: any) => x.text === "See you at the lighthouse");
        expect(m.senderName).toBe("Zoe Example");
        expect(m.at).toMatch(/Z$/);
        expect(m.atLocal).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    });

    test("messages: search, chats, codes", async () => {
        expect((await get("/messages/search?q=PINEAPPLE&since=30d")).body.count).toBe(1);
        expect((await get("/messages/search?q=pineapple&since=500d")).body.count).toBe(2);
        const chats = (await get("/messages/chats")).body;
        expect(chats.total).toBe(3);
        expect(chats.chats.find((c: any) => c.identifier === "chat123").title).toBe("Book club");
        expect(chats.chats.find((c: any) => c.identifier === "+351 900 000 001").title).toBe("Zoe Example");
        const codes = (await get("/messages/codes?since=1d")).body;
        expect(codes.codes).toHaveLength(1);
        expect(codes.codes[0]).toMatchObject({ code: "482913", sender: "BANKX" });
    });

    test("contacts", async () => {
        expect((await get("/contacts/search?q=zoe")).body.contacts[0]).toMatchObject({ name: "Zoe Example", organization: "Acme" });
        expect((await get("/contacts/search?q=211111")).body.contacts[0].name).toBe("Plumbing Ltd");
        expect((await get("/contacts/resolve?handles=alice@example.org,%2B000")).body.names).toEqual({ "alice@example.org": "Alice Sample", "+000": null });
    });

    test("calls", async () => {
        const { body } = await get("/calls?since=2d");
        expect(body.count).toBe(3);
        expect(body.calls.map((c: any) => c.status)).toEqual(["connected", "missed", "answered"]);
        expect(body.calls[2]).toMatchObject({ name: "Zoe Example", durationSec: 125, service: "phone" });
        expect((await get("/calls?missed=true")).body.calls[0].name).toBe("Plumbing Ltd");
    });

    test("calendar and reminders", async () => {
        const cal = (await get("/calendar/events")).body;
        expect(cal.count).toBe(1);
        expect(cal.events[0]).toMatchObject({ title: "Dentist", calendar: "Home", account: "iCloud", location: "Somewhere Square" });
        const rem = (await get("/reminders")).body;
        expect(rem.reminders.map((r: any) => r.title)).toEqual(["Buy milk"]);
        expect(rem.reminders[0].list).toBe("Errands");
        expect((await get("/reminders?completed=true")).body.total).toBe(2);
    });

    test("notes skip locked and deleted", async () => {
        const list = (await get("/notes")).body;
        expect(list.notes.map((n: any) => n.title)).toEqual(["Garden plan"]);
        expect(list.lockedSkipped).toBe(1);
        expect((await get("/notes?q=basil")).body.notes[0].match).toContain("basil");
        expect((await get("/notes/get?id=1")).body.body).toContain("tomatoes");
        expect((await get("/notes/get?id=2")).body).toMatchObject({ locked: true, body: null });
    });

    test("safari, photos, voice memos", async () => {
        expect((await get("/safari/history?q=example.net")).body.visits[0].title).toBe("Example B");
        const ph = (await get("/photos")).body;
        expect(ph.count).toBe(2);
        expect(ph.photos[0]).toMatchObject({ uuid: "U-1", favorite: true, persons: ["Zoe Example"], albums: ["Holidays"], location: { lat: 38.7, lon: -9.1 } });
        expect(ph.photos[1]).toMatchObject({ kind: "video", location: null });
        expect((await get("/photos?person=zoe")).body.count).toBe(1);
        const albums = (await get("/photos/albums")).body;
        expect(albums.albums[0].title).toBe("Holidays");
        const vm = (await get("/voicememos")).body;
        expect(vm.recordings[0]).toMatchObject({ title: "Kitchen idea", durationSec: 62, downloaded: true });
    });

    test("unavailable sources answer 503 with a status", async () => {
        expect(await get("/screentime")).toMatchObject({ status: 503, body: { status: "not-available" } });
        expect(await get("/mail")).toMatchObject({ status: 503, body: { status: "not-used" } });
    });

    test("databases are opened read-only", async () => {
        const { withDb } = await import("../src/util");
        expect(() => withDb(`${home}/Library/Safari/History.db`, db => db.exec("DELETE FROM history_items"))).toThrow();
    });
});
