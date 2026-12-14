// Contacts: AddressBook-v22.abcddb (the root db plus one per account under Sources/*).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { columns, handleKey, hasTable, lib, like, listDir, SourceError, withDb } from "./util";

export type Contact = { id: string; name: string; organization: string | null; phones: string[]; emails: string[] };

export function contactDbs(): string[] {
    const root = lib("Application Support", "AddressBook");
    const out: string[] = [];
    const main = join(root, "AddressBook-v22.abcddb");
    const sources = listDir(join(root, "Sources"));
    if (existsSync(main)) out.push(main);
    for (const s of sources) {
        const file = join(root, "Sources", s, "AddressBook-v22.abcddb");
        if (existsSync(file)) out.push(file);
    }
    if (!out.length) {
        // listDir on the root throws no-fda when it is blocked
        listDir(root);
        throw new SourceError("not-used", "no AddressBook databases");
    }
    return out;
}

const NAME = `TRIM(COALESCE(r.ZFIRSTNAME,'') || ' ' || COALESCE(r.ZLASTNAME,''))`;

function readDb(file: string, q: string | null, limit: number): Contact[] {
    return withDb(file, db => {
        if (!hasTable(db, "ZABCDRECORD")) return [];
        const hasPhone = hasTable(db, "ZABCDPHONENUMBER"), hasMail = hasTable(db, "ZABCDEMAILADDRESS");
        const cols = columns(db, "ZABCDRECORD");
        const nick = cols.has("ZNICKNAME") ? "r.ZNICKNAME" : "NULL";
        const where: string[] = [`(r.ZFIRSTNAME IS NOT NULL OR r.ZLASTNAME IS NOT NULL OR r.ZORGANIZATION IS NOT NULL)`];
        const params: (string | number)[] = [];
        if (q) {
            const p = like(q);
            const parts = [`${NAME} LIKE ? ESCAPE '\\'`, `r.ZORGANIZATION LIKE ? ESCAPE '\\'`, `${nick} LIKE ? ESCAPE '\\'`];
            params.push(p, p, p);
            if (hasPhone) {
                const digits = q.replace(/\D/g, "");
                if (digits.length >= 3) {
                    parts.push(`r.Z_PK IN (SELECT ZOWNER FROM ZABCDPHONENUMBER WHERE REPLACE(REPLACE(REPLACE(REPLACE(ZFULLNUMBER,' ',''),'-',''),'(',''),')','') LIKE ?)`);
                    params.push(`%${digits}%`);
                }
            }
            if (hasMail) { parts.push(`r.Z_PK IN (SELECT ZOWNER FROM ZABCDEMAILADDRESS WHERE ZADDRESS LIKE ? ESCAPE '\\')`); params.push(p); }
            where.push(`(${parts.join(" OR ")})`);
        }
        params.push(limit);
        const rows = db.query(`SELECT r.Z_PK AS pk, ${cols.has("ZUNIQUEID") ? "r.ZUNIQUEID" : "r.Z_PK"} AS uid, ${NAME} AS name, r.ZORGANIZATION AS org, ${nick} AS nick
            FROM ZABCDRECORD r WHERE ${where.join(" AND ")} ORDER BY name LIMIT ?`).all(...params) as any[];
        const phones = hasPhone ? db.query(`SELECT ZFULLNUMBER AS v FROM ZABCDPHONENUMBER WHERE ZOWNER = ? AND ZFULLNUMBER IS NOT NULL`) : null;
        const mails = hasMail ? db.query(`SELECT ZADDRESS AS v FROM ZABCDEMAILADDRESS WHERE ZOWNER = ? AND ZADDRESS IS NOT NULL`) : null;
        return rows.map(r => ({
            id: String(r.uid),
            name: r.name || r.nick || r.org || "",
            organization: r.org ?? null,
            phones: phones ? (phones.all(r.pk) as any[]).map(x => String(x.v)) : [],
            emails: mails ? (mails.all(r.pk) as any[]).map(x => String(x.v)) : [],
        }));
    }, "not-used");
}

/** Searches contacts by name, organization, phone digits or e-mail; deduplicated across sources. */
export function searchContacts(q: string | null, limit: number): Contact[] {
    const seen = new Map<string, Contact>();
    for (const file of contactDbs()) {
        for (const c of readDb(file, q, limit)) {
            const key = `${c.name}|${c.phones.join(",")}|${c.emails.join(",")}`;
            if (!seen.has(key)) seen.set(key, c);
        }
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit);
}

type Book = { at: number; map: Map<string, string> };
let book: Book | null = null;

/** Map from phone key / lower-cased e-mail to display name; kept in memory only, for 5 minutes. */
export function nameBook(): Map<string, string> {
    if (book && Date.now() - book.at < 300_000) return book.map;
    const map = new Map<string, string>();
    try {
        for (const c of searchContacts(null, 1_000_000)) {
            if (!c.name) continue;
            for (const v of [...c.phones, ...c.emails]) {
                const k = handleKey(v);
                if (k && !map.has(k)) map.set(k, c.name);
            }
        }
    } catch { /* contacts unavailable: names stay unresolved */ }
    book = { at: Date.now(), map };
    return map;
}

export function resolveName(handle: string | null | undefined): string | null {
    if (!handle) return null;
    const k = handleKey(handle);
    return k ? nameBook().get(k) ?? null : null;
}

export function resetNameBook() { book = null; }

/** Resolver function for message/call handles (names stay null when Contacts are unreadable). */
export const resolver = () => resolveName;
