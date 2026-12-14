// Builds a fake $HOME with synthetic Apple databases. Every name, number and text here is invented.
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APPLE_EPOCH } from "../src/util";

export const T0 = new Date("2026-01-10T12:00:00Z");
export const appleSec = (d: Date) => d.getTime() / 1000 - APPLE_EPOCH;
export const appleNs = (d: Date) => BigInt(Math.floor(appleSec(d))) * 1_000_000_000n;
const ago = (h: number) => new Date(Date.now() - h * 3_600_000);

/** typedstream blob shaped like a real attributedBody: header, NSString class, '+', length, utf-8. */
export function typedstream(text: string): Uint8Array {
    const body = Buffer.from(text, "utf8");
    const len = body.length < 0x80 ? Buffer.from([body.length])
        : body.length < 0x10000 ? Buffer.from([0x81, body.length & 0xff, body.length >> 8])
            : Buffer.from([0x82, ...new Uint8Array(new Uint32Array([body.length]).buffer)]);
    return new Uint8Array(Buffer.concat([
        Buffer.from([0x04, 0x0b]), Buffer.from("streamtyped"), Buffer.from([0x81, 0xe8, 0x03, 0x84, 0x01, 0x40, 0x84, 0x84, 0x84]),
        Buffer.from([0x12]), Buffer.from("NSAttributedString"), Buffer.from([0x00, 0x84, 0x84, 0x08]), Buffer.from("NSObject"),
        Buffer.from([0x00, 0x85, 0x92, 0x84, 0x84, 0x84, 0x08]), Buffer.from("NSString"), Buffer.from([0x01, 0x94, 0x84, 0x01, 0x2b]),
        len, body, Buffer.from([0x86, 0x84, 0x02, 0x69, 0x49]),
    ]));
}

function pb(field: number, payload: Uint8Array): Uint8Array {
    const varint = (n: number) => { const out: number[] = []; while (n > 0x7f) { out.push((n & 0x7f) | 0x80); n >>>= 7; } out.push(n); return out; };
    return new Uint8Array([...varint(field * 8 + 2), ...varint(payload.length), ...payload]);
}

/** gzip(NoteStoreProto{1: version, 2: Document{3: Note{2: text}}}). */
export function noteBlob(text: string): Uint8Array {
    const note = pb(2, new TextEncoder().encode(text));
    const doc = pb(3, note);
    return Bun.gzipSync(new Uint8Array([0x08, 0x00, ...pb(2, doc)]));
}

export function makeHome(): string {
    const home = mkdtempSync(join(tmpdir(), "apple-bridge-test-"));
    const L = (...p: string[]) => join(home, "Library", ...p);
    const open = (path: string) => { mkdirSync(join(path, ".."), { recursive: true }); return new Database(path, { create: true }); };

    // Messages
    const m = open(L("Messages", "chat.db"));
    m.exec(`PRAGMA journal_mode=WAL;
        CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT, service TEXT);
        CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, guid TEXT, chat_identifier TEXT, display_name TEXT, service_name TEXT);
        CREATE TABLE message (ROWID INTEGER PRIMARY KEY, guid TEXT, text TEXT, attributedBody BLOB, date INTEGER, is_from_me INTEGER,
            service TEXT, handle_id INTEGER, associated_message_type INTEGER DEFAULT 0, cache_has_attachments INTEGER DEFAULT 0);
        CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
        CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER);
        INSERT INTO handle VALUES (1, '+351 900 000 001', 'iMessage'), (2, 'BANKX', 'SMS'), (3, 'alice@example.org', 'iMessage');
        INSERT INTO chat VALUES (1, 'c1', '+351 900 000 001', '', 'iMessage'), (2, 'c2', 'BANKX', NULL, 'SMS'), (3, 'c3', 'chat123', 'Book club', 'iMessage');
        INSERT INTO chat_handle_join VALUES (1,1),(2,2),(3,1),(3,3);`);
    const ins = m.query("INSERT INTO message (ROWID, guid, text, attributedBody, date, is_from_me, service, handle_id, associated_message_type) VALUES (?,?,?,?,?,?,?,?,?)");
    const link = m.query("INSERT INTO chat_message_join VALUES (?, ?)");
    const msgs: [number, string | null, Uint8Array | null, Date, number, string, number, number, number][] = [
        [1, "See you at the lighthouse", null, ago(5), 0, "iMessage", 1, 0, 1],
        [2, null, typedstream("Body only text about pineapples"), ago(4), 0, "iMessage", 1, 0, 1],
        [3, "Your verification code is 482913. Do not share it.", null, ago(2), 0, "SMS", 2, 0, 2],
        [4, "Liked “See you”", null, ago(1), 1, "iMessage", 1, 2000, 1],
        [5, "Group hello", null, ago(3), 1, "iMessage", 0, 0, 3],
        [6, "Old message about pineapples", null, new Date(Date.now() - 400 * 86_400_000), 0, "iMessage", 3, 0, 3],
    ];
    for (const [id, text, body, at, fromMe, svc, h, assoc, chat] of msgs) {
        ins.run(id, `g${id}`, text, body, appleNs(at), fromMe, svc, h, assoc);
        link.run(chat, id);
    }
    m.close();

    // Contacts
    const c = open(L("Application Support", "AddressBook", "Sources", "SRC1", "AddressBook-v22.abcddb"));
    c.exec(`CREATE TABLE ZABCDRECORD (Z_PK INTEGER PRIMARY KEY, ZUNIQUEID TEXT, ZFIRSTNAME TEXT, ZLASTNAME TEXT, ZMIDDLENAME TEXT, ZNICKNAME TEXT, ZORGANIZATION TEXT);
        CREATE TABLE ZABCDPHONENUMBER (Z_PK INTEGER PRIMARY KEY, ZOWNER INTEGER, ZFULLNUMBER TEXT);
        CREATE TABLE ZABCDEMAILADDRESS (Z_PK INTEGER PRIMARY KEY, ZOWNER INTEGER, ZADDRESS TEXT);
        INSERT INTO ZABCDRECORD VALUES (1, 'u1', 'Zoe', 'Example', NULL, NULL, 'Acme'), (2, 'u2', 'Alice', 'Sample', NULL, NULL, NULL), (3, 'u3', NULL, NULL, NULL, NULL, 'Plumbing Ltd');
        INSERT INTO ZABCDPHONENUMBER VALUES (1, 1, '900000001'), (2, 3, '+351 211 111 111');
        INSERT INTO ZABCDEMAILADDRESS VALUES (1, 2, 'Alice@Example.org');`);
    c.close();

    // Call history
    const k = open(L("Application Support", "CallHistoryDB", "CallHistory.storedata"));
    k.exec(`CREATE TABLE ZCALLRECORD (Z_PK INTEGER PRIMARY KEY, ZDATE REAL, ZDURATION REAL, ZADDRESS TEXT, ZORIGINATED INTEGER, ZANSWERED INTEGER, ZNAME TEXT, ZSERVICE_PROVIDER TEXT)`);
    const kc = k.query("INSERT INTO ZCALLRECORD (ZDATE, ZDURATION, ZADDRESS, ZORIGINATED, ZANSWERED, ZNAME, ZSERVICE_PROVIDER) VALUES (?,?,?,?,?,?,?)");
    kc.run(appleSec(ago(10)), 125.4, "+351900000001", 0, 1, null, "com.apple.Telephony");
    kc.run(appleSec(ago(8)), 0, "+351 211 111 111", 0, 0, null, "com.apple.Telephony");
    kc.run(appleSec(ago(6)), 30, "alice@example.org", 1, 1, null, "com.apple.FaceTime");
    k.close();

    // Calendar
    const cal = open(L("Group Containers", "group.com.apple.calendar", "Calendar.sqlitedb"));
    cal.exec(`CREATE TABLE Store (ROWID INTEGER PRIMARY KEY, name TEXT);
        CREATE TABLE Calendar (ROWID INTEGER PRIMARY KEY, title TEXT, store_id INTEGER);
        CREATE TABLE Location (ROWID INTEGER PRIMARY KEY, title TEXT);
        CREATE TABLE CalendarItem (ROWID INTEGER PRIMARY KEY, summary TEXT, start_date REAL, end_date REAL, all_day INTEGER, description TEXT, calendar_id INTEGER, location_id INTEGER, entity_type INTEGER);
        INSERT INTO Store VALUES (1, 'iCloud'); INSERT INTO Calendar VALUES (1, 'Home', 1), (2, 'Work', 1);
        INSERT INTO Location VALUES (1, 'Somewhere Square');`);
    const ci = cal.query("INSERT INTO CalendarItem (summary, start_date, end_date, all_day, description, calendar_id, location_id, entity_type) VALUES (?,?,?,?,?,?,?,?)");
    ci.run("Dentist", appleSec(new Date(Date.now() + 86_400_000)), appleSec(new Date(Date.now() + 90_000_000)), 0, "bring card", 1, 1, 2);
    ci.run("Far future", appleSec(new Date(Date.now() + 60 * 86_400_000)), null, 1, null, 2, null, 2);
    cal.close();

    // Reminders
    const r = open(L("Group Containers", "group.com.apple.reminders", "Container_v1", "Stores", "Data-ABC.sqlite"));
    r.exec(`CREATE TABLE ZREMCDBASELIST (Z_PK INTEGER PRIMARY KEY, ZNAME TEXT);
        CREATE TABLE ZREMCDREMINDER (Z_PK INTEGER PRIMARY KEY, ZTITLE TEXT, ZNOTES TEXT, ZCOMPLETED INTEGER, ZCOMPLETIONDATE REAL, ZDUEDATE REAL, ZPRIORITY INTEGER, ZFLAGGED INTEGER, ZLIST INTEGER, ZMARKEDFORDELETION INTEGER);
        INSERT INTO ZREMCDBASELIST VALUES (1, 'Errands');`);
    const ri = r.query("INSERT INTO ZREMCDREMINDER (ZTITLE, ZNOTES, ZCOMPLETED, ZDUEDATE, ZPRIORITY, ZFLAGGED, ZLIST, ZMARKEDFORDELETION) VALUES (?,?,?,?,?,?,?,?)");
    ri.run("Buy milk", null, 0, appleSec(T0), 1, 1, 1, 0);
    ri.run("Done thing", null, 1, null, 0, 0, 1, 0);
    ri.run("Deleted thing", null, 0, null, 0, 0, 1, 1);
    r.close();

    // Notes
    const n = open(L("Group Containers", "group.com.apple.notes", "NoteStore.sqlite"));
    n.exec(`CREATE TABLE ZICCLOUDSYNCINGOBJECT (Z_PK INTEGER PRIMARY KEY, ZTITLE1 TEXT, ZTITLE2 TEXT, ZSNIPPET TEXT, ZMODIFICATIONDATE1 REAL, ZCREATIONDATE3 REAL, ZFOLDER INTEGER, ZISPASSWORDPROTECTED INTEGER, ZMARKEDFORDELETION INTEGER);
        CREATE TABLE ZICNOTEDATA (Z_PK INTEGER PRIMARY KEY, ZNOTE INTEGER, ZDATA BLOB);
        INSERT INTO ZICCLOUDSYNCINGOBJECT (Z_PK, ZTITLE2) VALUES (100, 'Ideas');`);
    const no = n.query("INSERT INTO ZICCLOUDSYNCINGOBJECT (Z_PK, ZTITLE1, ZSNIPPET, ZMODIFICATIONDATE1, ZFOLDER, ZISPASSWORDPROTECTED, ZMARKEDFORDELETION) VALUES (?,?,?,?,?,?,?)");
    const nd = n.query("INSERT INTO ZICNOTEDATA (ZNOTE, ZDATA) VALUES (?, ?)");
    no.run(1, "Garden plan", "tomatoes", appleSec(ago(1)), 100, 0, 0); nd.run(1, noteBlob("Garden plan\nPlant tomatoes and basil near the fence"));
    no.run(2, "Secret", null, appleSec(ago(2)), 100, 1, 0); nd.run(2, new Uint8Array([1, 2, 3, 4, 5]));
    no.run(3, "Trash", null, appleSec(ago(3)), 100, 0, 1); nd.run(3, noteBlob("basil in trash"));
    n.close();

    // Safari
    const s = open(L("Safari", "History.db"));
    s.exec(`CREATE TABLE history_items (id INTEGER PRIMARY KEY, url TEXT, visit_count INTEGER);
        CREATE TABLE history_visits (id INTEGER PRIMARY KEY, history_item INTEGER, visit_time REAL, title TEXT);
        INSERT INTO history_items VALUES (1, 'https://example.com/a', 3), (2, 'https://example.net/b', 1);`);
    s.query("INSERT INTO history_visits (history_item, visit_time, title) VALUES (?,?,?)").run(1, appleSec(ago(1)), "Example A");
    s.query("INSERT INTO history_visits (history_item, visit_time, title) VALUES (?,?,?)").run(2, appleSec(ago(2)), "Example B");
    s.close();

    // Photos
    const p = open(join(home, "Pictures", "Photos Library.photoslibrary", "database", "Photos.sqlite"));
    p.exec(`CREATE TABLE ZASSET (Z_PK INTEGER PRIMARY KEY, ZUUID TEXT, ZDATECREATED REAL, ZKIND INTEGER, ZFAVORITE INTEGER, ZLATITUDE REAL, ZLONGITUDE REAL, ZFILENAME TEXT, ZTRASHEDSTATE INTEGER);
        CREATE TABLE ZPERSON (Z_PK INTEGER PRIMARY KEY, ZFULLNAME TEXT, ZDISPLAYNAME TEXT, ZFACECOUNT INTEGER);
        CREATE TABLE ZDETECTEDFACE (Z_PK INTEGER PRIMARY KEY, ZASSETFORFACE INTEGER, ZPERSONFORFACE INTEGER);
        CREATE TABLE ZGENERICALBUM (Z_PK INTEGER PRIMARY KEY, ZTITLE TEXT, ZKIND INTEGER, ZCACHEDCOUNT INTEGER, ZTRASHEDSTATE INTEGER);
        CREATE TABLE Z_30ASSETS (Z_30ALBUMS INTEGER, Z_3ASSETS INTEGER);
        INSERT INTO ZPERSON VALUES (1, 'Zoe Example', 'Zoe', 5);
        INSERT INTO ZGENERICALBUM VALUES (1, 'Holidays', 2, 1, 0);`);
    const pa = p.query("INSERT INTO ZASSET VALUES (?,?,?,?,?,?,?,?,?)");
    pa.run(1, "U-1", appleSec(ago(24)), 0, 1, 38.7, -9.1, "IMG_1.HEIC", 0);
    pa.run(2, "U-2", appleSec(ago(48)), 1, 0, -180, -180, "IMG_2.MOV", 0);
    pa.run(3, "U-3", appleSec(ago(50)), 0, 0, null, null, "IMG_3.HEIC", 1);
    p.exec(`INSERT INTO ZDETECTEDFACE VALUES (1, 1, 1); INSERT INTO Z_30ASSETS VALUES (1, 1);`);
    p.close();

    // Voice Memos
    const vdir = L("Group Containers", "group.com.apple.VoiceMemos.shared", "Recordings");
    const v = open(join(vdir, "CloudRecordings.db"));
    v.exec(`CREATE TABLE ZCLOUDRECORDING (Z_PK INTEGER PRIMARY KEY, ZDATE REAL, ZDURATION REAL, ZPATH TEXT, ZCUSTOMLABEL TEXT, ZENCRYPTEDTITLE TEXT)`);
    v.query("INSERT INTO ZCLOUDRECORDING (ZDATE, ZDURATION, ZPATH, ZCUSTOMLABEL) VALUES (?,?,?,?)").run(appleSec(ago(3)), 61.6, "20260110 120000.m4a", "Kitchen idea");
    v.close();
    writeFileSync(join(vdir, "20260110 120000.m4a"), "not really audio");

    // Screen Time (empty /app/usage → not-available)
    const kn = open(L("Application Support", "Knowledge", "knowledgeC.db"));
    kn.exec(`CREATE TABLE ZOBJECT (Z_PK INTEGER PRIMARY KEY, ZSTREAMNAME TEXT, ZVALUESTRING TEXT, ZSTARTDATE REAL, ZENDDATE REAL)`);
    kn.close();
    // no ~/Library/Mail → not-used
    return home;
}
