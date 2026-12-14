// Call history, Calendar, Reminders, Notes, Safari, Photos — all read-only. Voice Memos, Screen Time, Mail, Find My live in misc.ts.
import type { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { resolver } from "./contacts";
import {
    SourceError, clamp, columns, decodeNoteBody, fold, fromApple, hasTable, home, lib, like, listDir, parseDate,
    parseSince, pick, stamp, toAppleSeconds, withDb,
} from "./util";

export * from "./misc";

const text = (v: unknown) => v === null || v === undefined ? null : v instanceof Uint8Array ? new TextDecoder().decode(v) : String(v);
const snippet = (s: string | null, max = 280) => s === null || s === undefined ? null : (t => t.length > max ? t.slice(0, max - 1) + "…" : t)(String(s).replace(/\s+/g, " ").trim());
const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => (m.get(k) ?? m.set(k, []).get(k)!).push(v);

// ---- Call history -----------------------------------------------------------------------

export const callDb = () => lib("Application Support", "CallHistoryDB", "CallHistory.storedata");

const CALL_SERVICE: Record<string, string> = { "com.apple.Telephony": "phone", "com.apple.FaceTime": "facetime" };

/** Recent calls: direction, answered/missed, duration, number, contact name. */
export function calls(q: URLSearchParams) {
    const since = parseSince(q.get("since"), 30 * 86_400_000);
    const limit = clamp(q.get("limit"), 50, 1, 1000);
    const missedOnly = q.get("missed") === "true";
    const needle = fold(q.get("q")).trim();
    const name = resolver();
    return withDb(callDb(), db => {
        const c = columns(db, "ZCALLRECORD");
        if (!c.size) throw new SourceError("not-available", "unknown CallHistory schema");
        const rows = db.query(`SELECT ZDATE date, ZDURATION duration, ZADDRESS address, ZORIGINATED out, ZANSWERED answered,
                ${pick(c, "ZNAME") ?? "NULL"} name, ${pick(c, "ZSERVICE_PROVIDER") ?? "NULL"} provider
            FROM ZCALLRECORD WHERE ZDATE >= ? ORDER BY ZDATE DESC LIMIT 20000`).all(toAppleSeconds(since)) as Record<string, any>[];
        const out = [];
        for (const r of rows) {
            const address = text(r.address);
            const outgoing = !!r.out;
            const missed = !outgoing && !r.answered;
            if (missedOnly && !missed) continue;
            const contact = name(address) ?? (r.name || null);
            if (needle && !fold(contact).includes(needle) && !fold(address).includes(needle)) continue;
            out.push({
                ...stamp(fromApple(r.date)), direction: outgoing ? "outgoing" : "incoming",
                status: outgoing ? (r.duration > 0 ? "connected" : "not-connected") : r.answered ? "answered" : "missed",
                durationSec: Math.round(Number(r.duration ?? 0)), address, name: contact,
                service: CALL_SERVICE[r.provider] ?? r.provider ?? null,
            });
            if (out.length >= limit) break;
        }
        return { since: since.toISOString(), count: out.length, calls: out };
    });
}

// ---- Calendar ---------------------------------------------------------------------------

export const calendarDb = () => lib("Group Containers", "group.com.apple.calendar", "Calendar.sqlitedb");

/** Events overlapping [from, to); recurring series appear as their stored rows. */
export function calendarEvents(q: URLSearchParams) {
    const from = parseDate(q.get("from"), new Date(Date.now() - 86_400_000));
    const to = parseDate(q.get("to"), new Date(from.getTime() + 14 * 86_400_000));
    const limit = clamp(q.get("limit"), 100, 1, 2000);
    const needle = fold(q.get("q")).trim();
    const onlyCal = fold(q.get("calendar")).trim();
    return withDb(calendarDb(), db => {
        const ci = columns(db, "CalendarItem");
        if (!ci.size) throw new SourceError("not-available", "CalendarItem table not found");
        const loc = hasTable(db, "Location") && ci.has("location_id") ? "LEFT JOIN Location l ON l.ROWID = i.location_id" : "";
        const store = hasTable(db, "Store") && columns(db, "Calendar").has("store_id") ? "LEFT JOIN Store s ON s.ROWID = c.store_id" : "";
        const entity = ci.has("entity_type") ? "AND coalesce(i.entity_type, 2) = 2" : "";
        const rows = db.query(`SELECT i.ROWID id, i.summary title, i.start_date start, i.end_date end, ${ci.has("all_day") ? "i.all_day" : "0"} allDay,
                ${ci.has("description") ? "i.description" : "NULL"} notes, c.title calendar,
                ${store ? "s.name" : "NULL"} account, ${loc ? "l.title" : "NULL"} location
            FROM CalendarItem i LEFT JOIN Calendar c ON c.ROWID = i.calendar_id ${store} ${loc}
            WHERE i.start_date < ? AND coalesce(i.end_date, i.start_date) >= ? ${entity}
            ORDER BY i.start_date LIMIT 20000`).all(toAppleSeconds(to), toAppleSeconds(from)) as Record<string, any>[];
        const out = [];
        for (const r of rows) {
            if (needle && !fold(`${r.title} ${r.location} ${r.notes}`).includes(needle)) continue;
            if (onlyCal && !fold(r.calendar).includes(onlyCal)) continue;
            const s = stamp(fromApple(r.start)), e = stamp(fromApple(r.end));
            out.push({
                id: r.id, title: r.title, start: s.at, startLocal: s.atLocal, end: e.at, endLocal: e.atLocal, allDay: !!r.allDay,
                calendar: r.calendar, account: r.account, location: r.location, notes: snippet(r.notes),
            });
            if (out.length >= limit) break;
        }
        const calendars = db.query(`SELECT c.title title, ${store ? "s.name" : "NULL"} account FROM Calendar c ${store} ORDER BY c.title`).all() as { title: string; account: string | null }[];
        return { from: from.toISOString(), to: to.toISOString(), count: out.length, events: out, calendars };
    });
}

// ---- Reminders --------------------------------------------------------------------------

export const remindersDir = () => lib("Group Containers", "group.com.apple.reminders", "Container_v1", "Stores");

export function reminderStores(): string[] {
    return listDir(remindersDir()).filter(f => /^Data-.*\.sqlite$/.test(f)).map(f => join(remindersDir(), f));
}

/** Reminders: open ones by default; completed=true includes finished. */
export function reminders(q: URLSearchParams) {
    const includeCompleted = q.get("completed") === "true";
    const limit = clamp(q.get("limit"), 100, 1, 2000);
    const needle = fold(q.get("q")).trim();
    if (!existsSync(lib("Group Containers", "group.com.apple.reminders"))) throw new SourceError("not-used", "Reminders not used");
    const stores = reminderStores();
    if (!stores.length) throw new SourceError("not-used", "no Reminders databases");
    const out: Record<string, any>[] = [];
    let lists = 0;
    for (const file of stores) withDb(file, db => {
        const c = columns(db, "ZREMCDREMINDER");
        if (!c.size) return;
        const lt = hasTable(db, "ZREMCDBASELIST") ? "ZREMCDBASELIST" : null;
        const del = c.has("ZMARKEDFORDELETION") ? "AND coalesce(r.ZMARKEDFORDELETION, 0) = 0" : "";
        if (lt) lists += Number((db.query(`SELECT count(*) n FROM ${lt}`).get() as { n: number }).n);
        const rows = db.query(`SELECT r.ZTITLE title, ${c.has("ZNOTES") ? "r.ZNOTES" : "NULL"} notes, r.ZCOMPLETED completed,
                ${c.has("ZCOMPLETIONDATE") ? "r.ZCOMPLETIONDATE" : "NULL"} completedAt, ${c.has("ZDUEDATE") ? "r.ZDUEDATE" : "NULL"} due,
                ${c.has("ZPRIORITY") ? "r.ZPRIORITY" : "0"} priority, ${c.has("ZFLAGGED") ? "r.ZFLAGGED" : "0"} flagged,
                ${lt && c.has("ZLIST") ? "l.ZNAME" : "NULL"} list
            FROM ZREMCDREMINDER r ${lt && c.has("ZLIST") ? `LEFT JOIN ${lt} l ON l.Z_PK = r.ZLIST` : ""}
            WHERE r.ZTITLE IS NOT NULL ${del} ${includeCompleted ? "" : "AND coalesce(r.ZCOMPLETED, 0) = 0"}
            LIMIT 20000`).all() as Record<string, any>[];
        for (const r of rows) {
            if (needle && !fold(`${r.title} ${r.notes}`).includes(needle)) continue;
            const d = stamp(fromApple(r.due));
            out.push({ title: r.title, list: r.list, due: d.at, dueLocal: d.atLocal, completed: !!r.completed,
                completedAt: stamp(fromApple(r.completedAt)).at, priority: r.priority || 0, flagged: !!r.flagged, notes: snippet(r.notes) });
        }
    });
    out.sort((a, b) => String(a.due ?? "9999").localeCompare(String(b.due ?? "9999")));
    return { lists, total: out.length, count: Math.min(out.length, limit), reminders: out.slice(0, limit) };
}

// ---- Notes ------------------------------------------------------------------------------

export const notesDb = () => lib("Group Containers", "group.com.apple.notes", "NoteStore.sqlite");

type NoteRow = { id: number; title: string | null; snippet: string | null; modified: number | null; created: number | null; folder: string | null; locked: number; data: Uint8Array | null };

function noteRows(db: Database, withData: boolean, id?: number): NoteRow[] {
    const c = columns(db, "ZICCLOUDSYNCINGOBJECT");
    const title = pick(c, "ZTITLE1", "ZTITLE");
    const modified = pick(c, "ZMODIFICATIONDATE1", "ZMODIFICATIONDATE");
    const created = pick(c, "ZCREATIONDATE3", "ZCREATIONDATE1", "ZCREATIONDATE");
    const folderTitle = pick(c, "ZTITLE2");
    if (!title || !hasTable(db, "ZICNOTEDATA")) throw new SourceError("not-available", "unknown NoteStore schema");
    const folderJoin = folderTitle && c.has("ZFOLDER") ? "LEFT JOIN ZICCLOUDSYNCINGOBJECT f ON f.Z_PK = n.ZFOLDER" : "";
    return db.query(`SELECT n.Z_PK id, n.${title} title, ${c.has("ZSNIPPET") ? "n.ZSNIPPET" : "NULL"} snippet,
            ${modified ? `n.${modified}` : "NULL"} modified, ${created ? `n.${created}` : "NULL"} created,
            ${folderJoin ? `f.${folderTitle}` : "NULL"} folder, ${c.has("ZISPASSWORDPROTECTED") ? "coalesce(n.ZISPASSWORDPROTECTED,0)" : "0"} locked,
            ${withData ? "d.ZDATA" : "NULL"} data
        FROM ZICCLOUDSYNCINGOBJECT n JOIN ZICNOTEDATA d ON d.ZNOTE = n.Z_PK ${folderJoin}
        WHERE n.${title} IS NOT NULL ${c.has("ZMARKEDFORDELETION") ? "AND coalesce(n.ZMARKEDFORDELETION,0) = 0" : ""}
        ${id !== undefined ? "AND n.Z_PK = ?" : ""}
        ORDER BY modified DESC`).all(...(id !== undefined ? [id] : [])) as NoteRow[];
}

const noteMeta = (r: NoteRow) => {
    const m = stamp(fromApple(r.modified));
    return { id: r.id, title: r.title, folder: r.folder, modifiedAt: m.at, modifiedAtLocal: m.atLocal, createdAt: stamp(fromApple(r.created)).at };
};

/** Notes list, or full-text search with q (titles and decoded bodies). Locked notes are skipped. */
export function notes(q: URLSearchParams) {
    const needle = fold(q.get("q")).trim();
    const limit = clamp(q.get("limit"), 50, 1, 1000);
    const folder = fold(q.get("folder")).trim();
    return withDb(notesDb(), db => {
        const rows = noteRows(db, !!needle);
        let locked = 0;
        const out = [];
        for (const r of rows) {
            if (r.locked) { locked++; continue; }
            if (folder && fold(r.folder) !== folder) continue;
            let match: string | null = null;
            if (needle) {
                const flat = `${r.title}\n${decodeNoteBody(r.data) ?? r.snippet ?? ""}`.replace(/\s+/g, " ");
                const at = fold(flat).indexOf(needle);
                if (at < 0) continue;
                match = flat.slice(Math.max(0, at - 80), at + 160);
            }
            out.push({ ...noteMeta(r), snippet: snippet(r.snippet), ...(match !== null ? { match } : {}) });
            if (out.length >= limit) break;
        }
        return { total: rows.length, lockedSkipped: locked, count: out.length, notes: out };
    });
}

/** One note's plain text by id; a locked note returns locked: true without a body. */
export function note(q: URLSearchParams) {
    const id = Number(q.get("id"));
    if (!Number.isInteger(id)) throw new SourceError("error", "id is required");
    return withDb(notesDb(), db => {
        const r = noteRows(db, true, id)[0];
        if (!r) throw new SourceError("error", "note not found");
        return { ...noteMeta(r), locked: !!r.locked, body: r.locked ? null : decodeNoteBody(r.data) };
    });
}

// ---- Safari -----------------------------------------------------------------------------

export const safariDb = () => lib("Safari", "History.db");

/** Recent visits, optionally filtered by text in URL or title. */
export function safari(q: URLSearchParams) {
    const since = parseSince(q.get("since"), 7 * 86_400_000);
    const limit = clamp(q.get("limit"), 100, 1, 2000);
    const needle = q.get("q")?.trim();
    return withDb(safariDb(), db => {
        const rows = db.query(`SELECT v.visit_time t, v.title title, i.url url, i.visit_count visits
            FROM history_visits v JOIN history_items i ON i.id = v.history_item
            WHERE v.visit_time >= ? ${needle ? "AND (i.url LIKE ? ESCAPE '\\' OR v.title LIKE ? ESCAPE '\\')" : ""}
            ORDER BY v.visit_time DESC LIMIT ?`)
            .all(...[toAppleSeconds(since), ...(needle ? [like(needle), like(needle)] : []), limit]) as Record<string, any>[];
        const visits = rows.map(r => ({ ...stamp(fromApple(r.t)), title: r.title, url: r.url, totalVisits: r.visits }));
        return { since: since.toISOString(), count: visits.length, visits };
    });
}

// ---- Photos (metadata only) -------------------------------------------------------------

export const photosDb = () => join(home(), "Pictures", "Photos Library.photoslibrary", "database", "Photos.sqlite");

function assetAlbumJoin(db: Database): { table: string; album: string; asset: string } | null {
    for (const { name } of db.query("SELECT name FROM sqlite_master WHERE type='table' AND name GLOB 'Z_[0-9]*ASSETS'").all() as { name: string }[]) {
        const c = [...columns(db, name)];
        const album = c.find(x => /ALBUMS$/.test(x));
        const asset = c.find(x => /ASSETS$/.test(x));
        if (album && asset) return { table: name, album, asset };
    }
    return null;
}

/** Assets in a period with place, favourite flag, recognised persons and albums. Never reads image files. */
export function photos(q: URLSearchParams) {
    const from = parseDate(q.get("from"), new Date(Date.now() - 30 * 86_400_000));
    const to = parseDate(q.get("to"), new Date());
    const limit = clamp(q.get("limit"), 100, 1, 2000);
    const person = fold(q.get("person")).trim();
    const album = fold(q.get("album")).trim();
    return withDb(photosDb(), db => {
        const a = columns(db, "ZASSET");
        if (!a.size) throw new SourceError("not-available", "ZASSET table not found");
        const trashed = a.has("ZTRASHEDSTATE") ? "AND coalesce(z.ZTRASHEDSTATE,0) = 0" : "";
        const rows = db.query(`SELECT z.Z_PK pk, z.ZUUID uuid, z.ZDATECREATED date, z.ZKIND kind, ${a.has("ZFAVORITE") ? "z.ZFAVORITE" : "0"} fav,
                ${a.has("ZLATITUDE") ? "z.ZLATITUDE" : "NULL"} lat, ${a.has("ZLONGITUDE") ? "z.ZLONGITUDE" : "NULL"} lon,
                ${a.has("ZFILENAME") ? "z.ZFILENAME" : "NULL"} file
            FROM ZASSET z WHERE z.ZDATECREATED >= ? AND z.ZDATECREATED < ? ${trashed} ORDER BY z.ZDATECREATED DESC LIMIT 50000`)
            .all(toAppleSeconds(from), toAppleSeconds(to)) as Record<string, any>[];
        const pks = JSON.stringify(rows.map(r => r.pk as number));
        const persons = new Map<number, string[]>();
        const albums = new Map<number, string[]>();
        if (rows.length) {
            const f = columns(db, "ZDETECTEDFACE");
            const fAsset = pick(f, "ZASSETFORFACE", "ZASSET"), fPerson = pick(f, "ZPERSONFORFACE", "ZPERSON");
            if (fAsset && fPerson && hasTable(db, "ZPERSON")) {
                const pc = columns(db, "ZPERSON");
                const nm = pc.has("ZFULLNAME") ? "coalesce(nullif(p.ZFULLNAME,''), p.ZDISPLAYNAME)" : "p.ZDISPLAYNAME";
                for (const r of db.query(`SELECT f.${fAsset} asset, ${nm} name FROM ZDETECTEDFACE f JOIN ZPERSON p ON p.Z_PK = f.${fPerson}
                        WHERE f.${fAsset} IN (SELECT value FROM json_each(?)) AND ${nm} IS NOT NULL AND ${nm} <> ''`).all(pks) as { asset: number; name: string }[])
                    push(persons, r.asset, r.name);
            }
            const j = assetAlbumJoin(db);
            if (j && hasTable(db, "ZGENERICALBUM")) {
                for (const r of db.query(`SELECT x.${j.asset} asset, g.ZTITLE title FROM ${j.table} x JOIN ZGENERICALBUM g ON g.Z_PK = x.${j.album}
                        WHERE x.${j.asset} IN (SELECT value FROM json_each(?)) AND g.ZTITLE IS NOT NULL`).all(pks) as { asset: number; title: string }[])
                    push(albums, r.asset, r.title);
            }
        }
        const out = [];
        for (const r of rows) {
            const people = [...new Set(persons.get(r.pk) ?? [])];
            const inAlbums = albums.get(r.pk) ?? [];
            if (person && !people.some(p => fold(p).includes(person))) continue;
            if (album && !inAlbums.some(p => fold(p).includes(album))) continue;
            const hasLoc = r.lat !== null && r.lon !== null && r.lat !== -180 && Math.abs(r.lat) <= 90 && !(r.lat === 0 && r.lon === 0);
            out.push({
                uuid: r.uuid, ...stamp(fromApple(r.date)), kind: r.kind === 1 ? "video" : "photo", favorite: !!r.fav,
                location: hasLoc ? { lat: r.lat, lon: r.lon } : null, persons: people, albums: inAlbums, filename: r.file,
            });
            if (out.length >= limit) break;
        }
        return { from: from.toISOString(), to: to.toISOString(), inRange: rows.length, count: out.length, photos: out };
    });
}

/** Library totals, user albums and named persons. */
export function photoAlbums(q: URLSearchParams) {
    const limit = clamp(q.get("limit"), 200, 1, 2000);
    return withDb(photosDb(), db => {
        const g = columns(db, "ZGENERICALBUM");
        const albums = g.size ? db.query(`SELECT ZTITLE title, ${g.has("ZCACHEDCOUNT") ? "ZCACHEDCOUNT" : "NULL"} count FROM ZGENERICALBUM
            WHERE ZTITLE IS NOT NULL ${g.has("ZKIND") ? "AND ZKIND = 2" : ""} ${g.has("ZTRASHEDSTATE") ? "AND coalesce(ZTRASHEDSTATE,0) = 0" : ""} ORDER BY ZTITLE LIMIT ?`).all(limit) : [];
        const pc = columns(db, "ZPERSON");
        const nm = pc.has("ZFULLNAME") ? "coalesce(nullif(ZFULLNAME,''), ZDISPLAYNAME)" : "ZDISPLAYNAME";
        const persons = pc.size ? db.query(`SELECT ${nm} name, ${pc.has("ZFACECOUNT") ? "ZFACECOUNT" : "NULL"} faces FROM ZPERSON
            WHERE ${nm} IS NOT NULL AND ${nm} <> '' ORDER BY faces DESC LIMIT ?`).all(limit) : [];
        const assets = Number((db.query("SELECT count(*) n FROM ZASSET").get() as { n: number }).n);
        return { assets, albums, persons };
    });
}
