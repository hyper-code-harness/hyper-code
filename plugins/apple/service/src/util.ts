// Shared helpers of apple-bridge: read-only SQLite access, Apple time, typedstream and protobuf decoding.
import { Database } from "bun:sqlite";
import { closeSync, copyFileSync, existsSync, mkdtempSync, openSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

export type Status = "ok" | "no-fda" | "no-permission" | "not-used" | "not-available" | "error";

/** An error that carries the source status, so the HTTP layer can answer 503 with it. */
export class SourceError extends Error {
    constructor(public status: Status, message: string) { super(message); }
}

export const home = () => process.env.APPLE_BRIDGE_HOME || homedir();
export const timeZone = () => process.env.APPLE_BRIDGE_TZ || "Europe/Lisbon";
export const lib = (...parts: string[]) => join(home(), "Library", ...parts);

/** Classifies a path without reading its content: missing, readable, or blocked by TCC. */
export function probe(path: string): "ok" | "missing" | "denied" {
    if (!existsSync(path)) return "missing";
    try {
        closeSync(openSync(path, "r"));
        return "ok";
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "EPERM" || code === "EACCES") return "denied";
        if (code === "ENOENT") return "missing";
        throw error;
    }
}

/** Lists a directory; TCC denial becomes SourceError("no-fda"), absence an empty list. */
export function listDir(path: string): string[] {
    try {
        return readdirSync(path);
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "EPERM" || code === "EACCES") throw new SourceError("no-fda", `no access to ${short(path)}`);
        if (code === "ENOENT" || code === "ENOTDIR") return [];
        throw error;
    }
}

export const short = (path: string) => path.startsWith(home()) ? "~" + path.slice(home().length) : path;

/**
 * Opens an SQLite file strictly read-only and runs fn. When a direct read-only open fails
 * (a WAL database whose -shm cannot be mapped), the db, -wal and -shm are copied into a private
 * temporary directory, read there and deleted right after — nothing stays on disk.
 */
export function withDb<T>(path: string, fn: (db: Database) => T, missing: Status = "not-used"): T {
    const state = probe(path);
    if (state === "missing") throw new SourceError(missing, `${short(path)} not found`);
    if (state === "denied") throw new SourceError("no-fda", `no Full Disk Access for ${short(path)}`);
    let db: Database | null = null;
    let copy: string | null = null;
    try {
        try {
            db = new Database(path, { readonly: true });
            db.exec("PRAGMA query_only = 1");
            db.query("SELECT count(*) FROM sqlite_master").get();
        } catch {
            db?.close();
            copy = mkdtempSync(join(tmpdir(), "apple-bridge-"));
            const target = join(copy, "db.sqlite");
            copyFileSync(path, target);
            for (const ext of ["-wal", "-shm"]) if (existsSync(path + ext)) copyFileSync(path + ext, target + ext);
            db = new Database(target, { readonly: true });
            db.exec("PRAGMA query_only = 1");
        }
        return fn(db);
    } finally {
        db?.close();
        if (copy) rmSync(copy, { recursive: true, force: true });
    }
}

/** Columns of a table (empty when the table does not exist). */
export function columns(db: Database, table: string): Set<string> {
    const rows = db.query(`PRAGMA table_info("${table.replace(/"/g, "")}")`).all() as { name: string }[];
    return new Set(rows.map(r => r.name));
}

export const hasTable = (db: Database, table: string) =>
    !!db.query("SELECT 1 FROM sqlite_master WHERE type IN ('table','view') AND name = ?").get(table);

/** First existing column of the candidates, or null. */
export const pick = (cols: Set<string>, ...names: string[]) => names.find(n => cols.has(n)) ?? null;

// ---- time -------------------------------------------------------------------------------

export const APPLE_EPOCH = 978_307_200;

/** Apple Core Data / Messages timestamp (seconds or nanoseconds since 2001-01-01 UTC) to Date. */
export function fromApple(value: unknown): Date | null {
    if (value === null || value === undefined || value === "") return null;
    let n = Number(value);
    if (!Number.isFinite(n) || n === 0) return null;
    if (Math.abs(n) > 1e11) n = n / 1e9;
    return new Date((n + APPLE_EPOCH) * 1000);
}

export const toAppleSeconds = (date: Date) => date.getTime() / 1000 - APPLE_EPOCH;
export const toAppleNanos = (date: Date) => BigInt(Math.floor(toAppleSeconds(date))) * 1_000_000_000n;

/** ISO UTC + local wall time in the configured zone (Europe/Lisbon by default). */
export function stamp(date: Date | null): { at: string | null; atLocal: string | null } {
    if (!date || Number.isNaN(date.getTime())) return { at: null, atLocal: null };
    const local = new Intl.DateTimeFormat("sv-SE", {
        timeZone: timeZone(), year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
    }).format(date);
    return { at: date.toISOString(), atLocal: local };
}

/** Accepts ISO dates and relative spans like 30m, 24h, 7d, 2w. */
export function parseSince(value: string | null | undefined, fallbackMs: number): Date {
    const now = Date.now();
    if (!value) return new Date(now - fallbackMs);
    const rel = /^(\d+)\s*(m|h|d|w)$/i.exec(value.trim());
    if (rel) {
        const unit = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 }[rel[2]!.toLowerCase() as "m"]!;
        return new Date(now - Number(rel[1]) * unit);
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw new SourceError("error", `bad date: ${value}`);
    return date;
}

export function parseDate(value: string | null | undefined, fallback: Date): Date {
    if (!value) return fallback;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw new SourceError("error", `bad date: ${value}`);
    return date;
}

export const clamp = (value: string | null | undefined, def: number, min: number, max: number) => {
    const n = Math.trunc(Number(value ?? def));
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def;
};

// ---- Messages attributedBody (NSArchiver typedstream) -------------------------------------

/**
 * Extracts the plain string of an NSAttributedString archived with NSArchiver (typedstream),
 * as stored in chat.db `message.attributedBody`. The string follows the `NSString` class name,
 * after a `+` marker, prefixed by its length: one byte, or 0x81 + uint16 LE, or 0x82 + uint32 LE.
 */
export function decodeAttributedBody(blob: Uint8Array | null | undefined): string | null {
    if (!blob || blob.length < 16) return null;
    const buf = Buffer.from(blob);
    const at = buf.indexOf("NSString");
    if (at < 0) return null;
    const plus = buf.indexOf(0x2b, at + 8);
    if (plus < 0 || plus - at > 24) return null;
    let p = plus + 1;
    let len = buf[p++]!;
    if (len === 0x81) { len = buf.readUInt16LE(p); p += 2; }
    else if (len === 0x82) { len = buf.readUInt32LE(p); p += 4; }
    else if (len > 0x7f) return null;
    if (p + len > buf.length) return null;
    return buf.subarray(p, p + len).toString("utf8");
}

/** Text of a message: `text` column, else decoded attributedBody; attachment placeholders removed. */
export function messageText(text: string | null, body: Uint8Array | null): string {
    const raw = text ?? decodeAttributedBody(body) ?? "";
    return raw.replace(/\uFFFC/g, "").trim();
}

// ---- protobuf (Notes) -------------------------------------------------------------------

function varint(buf: Uint8Array, pos: number): [number, number] {
    let result = 0, shift = 0, b: number;
    do {
        if (pos >= buf.length) throw new Error("truncated varint");
        b = buf[pos++]!;
        result += (b & 0x7f) * 2 ** shift;
        shift += 7;
    } while (b & 0x80);
    return [result, pos];
}

/** Length-delimited payloads of one field number in a protobuf message. */
export function pbField(buf: Uint8Array, field: number): Uint8Array[] {
    const out: Uint8Array[] = [];
    let pos = 0;
    while (pos < buf.length) {
        let key: number;
        [key, pos] = varint(buf, pos);
        const num = Math.floor(key / 8), type = key & 7;
        if (type === 0) [, pos] = varint(buf, pos);
        else if (type === 1) pos += 8;
        else if (type === 5) pos += 4;
        else if (type === 2) {
            let len: number;
            [len, pos] = varint(buf, pos);
            if (num === field) out.push(buf.subarray(pos, pos + len));
            pos += len;
        } else throw new Error(`unsupported wire type ${type}`);
    }
    return out;
}

/** Plain text of a Notes ZICNOTEDATA.ZDATA blob: gzip → NoteStoreProto.document(2).note(3).note_text(2). */
export function decodeNoteBody(blob: Uint8Array | null | undefined): string | null {
    if (!blob || blob.length < 4) return null;
    try {
        const raw = blob[0] === 0x1f && blob[1] === 0x8b ? Bun.gunzipSync(new Uint8Array(blob)) : blob;
        const doc = pbField(raw, 2)[0];
        const note = doc && pbField(doc, 3)[0];
        const text = note && pbField(note, 2)[0];
        return text ? new TextDecoder().decode(text).replace(/\uFFFC/g, "").trim() : null;
    } catch {
        return null;
    }
}

// ---- identifiers ------------------------------------------------------------------------

/** Key for matching a phone number regardless of formatting: last 9 digits. */
export function phoneKey(value: string): string | null {
    const digits = value.replace(/\D/g, "");
    return digits.length >= 7 ? digits.slice(-9) : null;
}

export const handleKey = (value: string) => value.includes("@") ? value.trim().toLowerCase() : phoneKey(value);

export const like = (q: string) => `%${q.replace(/[%_\\]/g, m => "\\" + m)}%`;

// ---- one-time codes ---------------------------------------------------------------------

const CODE_HINT = /(code|kod|код|código|codigo|c[oó]d\.?|otp|passcode|password|пароль|verification|verify|confirm|подтвержд|token|pin|2fa|one[- ]time|login|вход|autentica|авториз)/i;
const CODE_PATTERNS = [
    /\b([A-Z]{1,3}-\d{4,8})\b/,
    /(?:code|код|código|codigo|otp|pin|password|пароль)\D{0,25}?\b(\d{4,8})\b/i,
    /\b(\d{3}[- ]\d{3})\b/,
    /\b(\d{4,8})\b/,
];

/** One-time code in an SMS text, or null when the text does not look like one. */
export function extractCode(text: string | null | undefined): string | null {
    if (!text || !CODE_HINT.test(text)) return null;
    for (const re of CODE_PATTERNS) {
        const code = text.match(re)?.[1];
        if (!code) continue;
        const digits = code.replace(/\D/g, "");
        if (/^(19|20)\d{2}$/.test(code) || digits.length < 4 || digits.length > 8) continue;
        return code;
    }
    return null;
}

/** Case- and accent-insensitive comparable form. */
export const fold = (s: string | null | undefined) => String(s ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
