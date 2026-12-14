// Voice Memos, Screen Time, Mail and Find My (feasibility only) — read-only.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { clamp, columns, fold, fromApple, hasTable, lib, like, listDir, parseSince, pick, probe, SourceError, stamp, toAppleSeconds, withDb } from "./util";

// ---- Voice Memos ------------------------------------------------------------------------

export const voiceMemoDirs = () => [
    lib("Group Containers", "group.com.apple.VoiceMemos.shared", "Recordings"),
    lib("Application Support", "com.apple.voicememos", "Recordings"),
];

/** Path of CloudRecordings.db, or null when Voice Memos has no database (listDir throws no-fda when hidden). */
export function voiceMemoDb(): string | null {
    for (const d of voiceMemoDirs()) {
        const f = join(d, "CloudRecordings.db");
        if (existsSync(f)) return f;
        if (existsSync(d)) listDir(d);
    }
    const group = lib("Group Containers", "group.com.apple.VoiceMemos.shared");
    if (existsSync(group)) listDir(group);
    return null;
}

/** Recordings: title, date, duration and the absolute .m4a path (feed it to whisper for a transcript). */
export function voiceMemos(q: URLSearchParams) {
    const limit = clamp(q.get("limit"), 50, 1, 1000);
    const needle = fold(q.get("q")).trim();
    const file = voiceMemoDb();
    if (!file) throw new SourceError("not-used", "Voice Memos has no recordings on this Mac");
    const dir = join(file, "..");
    return withDb(file, db => {
        const c = columns(db, "ZCLOUDRECORDING");
        if (!c.size) throw new SourceError("not-available", "unknown Voice Memos schema");
        const label = c.has("ZCUSTOMLABEL") && c.has("ZENCRYPTEDTITLE") ? "coalesce(ZCUSTOMLABEL, ZENCRYPTEDTITLE)" : pick(c, "ZCUSTOMLABEL", "ZENCRYPTEDTITLE") ?? "NULL";
        const rows = db.query(`SELECT ZDATE date, ZDURATION duration, ZPATH path, ${label} title FROM ZCLOUDRECORDING ORDER BY ZDATE DESC`).all() as Record<string, any>[];
        const out = [];
        for (const r of rows) {
            if (needle && !fold(r.title).includes(needle)) continue;
            const path = r.path ? (String(r.path).startsWith("/") ? String(r.path) : join(dir, String(r.path))) : null;
            out.push({ title: r.title, ...stamp(fromApple(r.date)), durationSec: Math.round(Number(r.duration ?? 0)), path, downloaded: !!path && probe(path) === "ok" });
            if (out.length >= limit) break;
        }
        return { total: rows.length, count: out.length, recordings: out };
    });
}

// ---- Screen Time ------------------------------------------------------------------------

export const knowledgeDb = () => lib("Application Support", "Knowledge", "knowledgeC.db");

/** App usage per app from knowledgeC.db (/app/usage); not-available when that stream is empty (moved to Biome). */
export function screenTime(q: URLSearchParams) {
    const since = parseSince(q.get("since"), 86_400_000);
    const limit = clamp(q.get("limit"), 30, 1, 500);
    return withDb(knowledgeDb(), db => {
        if (!hasTable(db, "ZOBJECT")) throw new SourceError("not-available", "knowledgeC has no ZOBJECT table");
        const latest = db.query("SELECT max(ZENDDATE) t FROM ZOBJECT WHERE ZSTREAMNAME = '/app/usage'").get() as { t: number | null };
        if (!latest.t) throw new SourceError("not-available", "no /app/usage in knowledgeC on this macOS version (moved to Biome)");
        const rows = db.query(`SELECT ZVALUESTRING app, sum(ZENDDATE - ZSTARTDATE) secs, count(*) sessions, max(ZENDDATE) last
            FROM ZOBJECT WHERE ZSTREAMNAME = '/app/usage' AND ZSTARTDATE >= ? AND ZVALUESTRING IS NOT NULL
            GROUP BY ZVALUESTRING ORDER BY secs DESC LIMIT ?`).all(toAppleSeconds(since), limit) as Record<string, any>[];
        return {
            since: since.toISOString(), latestRecord: stamp(fromApple(latest.t)).at, count: rows.length,
            apps: rows.map(r => ({ app: r.app, minutes: Math.round(Number(r.secs) / 60), sessions: Number(r.sessions), lastAt: stamp(fromApple(r.last)).at })),
        };
    });
}

// ---- Mail -------------------------------------------------------------------------------

/** Newest Mail Envelope Index (~/Library/Mail/V<n>/MailData), or null when Apple Mail is not set up. */
export function mailDb(): string | null {
    const root = lib("Mail");
    if (!existsSync(root)) return null;
    const versions = listDir(root).filter(d => /^V\d+$/.test(d)).sort((a, b) => Number(b.slice(1)) - Number(a.slice(1)));
    for (const v of versions) { const f = join(root, v, "MailData", "Envelope Index"); if (existsSync(f)) return f; }
    return null;
}

/** Recent mail envelopes (subject, sender, mailbox, date); q filters subject/sender. No bodies. */
export function mail(q: URLSearchParams) {
    const since = parseSince(q.get("since"), 7 * 86_400_000);
    const limit = clamp(q.get("limit"), 50, 1, 1000);
    const needle = q.get("q")?.trim();
    const file = mailDb();
    if (!file) throw new SourceError("not-used", "Apple Mail has no mailboxes on this Mac");
    return withDb(file, db => {
        const m = columns(db, "messages");
        if (!m.size) throw new SourceError("not-available", "unknown Mail schema");
        const total = Number((db.query("SELECT count(*) n FROM messages").get() as { n: number }).n);
        if (!total) throw new SourceError("not-used", "Apple Mail has no messages");
        const rows = db.query(`SELECT m.date_received t, s.subject subject, a.address sender, a.comment senderName, mb.url mailbox, ${m.has("read") ? "m.read" : "NULL"} read
            FROM messages m LEFT JOIN subjects s ON s.ROWID = m.subject LEFT JOIN addresses a ON a.ROWID = m.sender
            LEFT JOIN mailboxes mb ON mb.ROWID = m.mailbox
            WHERE m.date_received >= ? ${m.has("deleted") ? "AND coalesce(m.deleted,0) = 0" : ""}
            ${needle ? "AND (s.subject LIKE ? ESCAPE '\\' OR a.address LIKE ? ESCAPE '\\' OR a.comment LIKE ? ESCAPE '\\')" : ""}
            ORDER BY m.date_received DESC LIMIT ?`).all(...[Math.floor(since.getTime() / 1000), ...(needle ? [like(needle), like(needle), like(needle)] : []), limit]) as Record<string, any>[];
        return {
            since: since.toISOString(), total, count: rows.length,
            messages: rows.map(r => ({ ...stamp(new Date(Number(r.t) * 1000)), subject: r.subject, sender: r.sender, senderName: r.senderName || null,
                mailbox: r.mailbox ? decodeURIComponent(String(r.mailbox).replace(/^[a-z]+:\/\/[^/]+\//i, "")) : null, read: r.read == null ? null : !!r.read })),
        };
    });
}

// ---- Find My (feasibility only) ---------------------------------------------------------

export function findMy(): { status: "ok" | "no-fda" | "not-used" | "not-available"; detail: string; files?: number } {
    const dir = lib("Caches", "com.apple.findmy.fmipcore");
    if (!existsSync(dir)) return { status: "not-available", detail: "no Find My cache (fmipcore) on this Mac; since macOS 14.4 it is encrypted with a Keychain key anyway" };
    if (probe(dir) === "denied") return { status: "no-fda", detail: "no access to the Find My cache" };
    const files = listDir(dir).filter(f => /\.data$/.test(f));
    let plaintext = false;
    const sample = files[0] ? join(dir, files[0]) : null;
    if (sample) { try { const b = readFileSync(sample)[0]; plaintext = b === 0x5b || b === 0x7b; } catch { /* unreadable */ } }
    return {
        status: "not-available",
        detail: plaintext ? "plaintext Find My cache present; parsing not implemented" : "Find My cache is encrypted (macOS 14.4+) — not supported",
        files: files.length,
    };
}
