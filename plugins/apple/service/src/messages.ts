// Messages: ~/Library/Messages/chat.db (read-only).
import type { Database } from "bun:sqlite";
import { resolver } from "./contacts";
import { clamp, columns, extractCode, fold, fromApple, lib, messageText, parseSince, stamp, toAppleNanos, withDb } from "./util";

export const chatDb = () => lib("Messages", "chat.db");

type Row = {
    id: number; guid: string; text: string | null; body: Uint8Array | null; date: number | bigint;
    fromMe: number; service: string | null; handle: string | null; chatId: number | null;
    chatIdent: string | null; chatName: string | null; assoc: number | null; attachments: number;
};

const SELECT = (cols: Set<string>) => `
    SELECT m.ROWID id, m.guid guid, m.text text, ${cols.has("attributedBody") ? "m.attributedBody" : "NULL"} body,
           m.date date, m.is_from_me fromMe, m.service service, h.id handle,
           c.ROWID chatId, c.chat_identifier chatIdent, c.display_name chatName,
           ${cols.has("associated_message_type") ? "m.associated_message_type" : "0"} assoc,
           ${cols.has("cache_has_attachments") ? "m.cache_has_attachments" : "0"} attachments
    FROM message m
    LEFT JOIN handle h ON h.ROWID = m.handle_id
    LEFT JOIN chat_message_join cmj ON cmj.message_id = m.ROWID
    LEFT JOIN chat c ON c.ROWID = cmj.chat_id`;

export type Message = {
    id: number; at: string | null; atLocal: string | null; fromMe: boolean; service: string | null;
    sender: string | null; senderName: string | null; chat: { id: number | null; identifier: string | null; name: string | null; group: boolean };
    text: string; hasAttachments: boolean;
};

function shape(r: Row, name: (h: string | null) => string | null): Message {
    const group = !!r.chatIdent && /^chat\d+/.test(r.chatIdent);
    const chatName = r.chatName || (group ? null : name(r.chatIdent));
    return {
        id: r.id, ...stamp(fromApple(r.date)), fromMe: !!r.fromMe, service: r.service,
        sender: r.fromMe ? null : r.handle, senderName: r.fromMe ? null : name(r.handle),
        chat: { id: r.chatId, identifier: r.chatIdent, name: chatName, group },
        text: messageText(r.text, r.body), hasAttachments: !!r.attachments,
    };
}

/** Rows newer than since, newest first; reactions (tapbacks) skipped. */
function scan(db: Database, sinceNs: bigint, where = "", params: (string | number | bigint)[] = [], limit = 5000): Row[] {
    const cols = columns(db, "message");
    const assoc = cols.has("associated_message_type") ? "AND coalesce(m.associated_message_type, 0) = 0" : "";
    return db.query(`${SELECT(cols)} WHERE m.date >= ? ${assoc} ${where} ORDER BY m.date DESC LIMIT ?`)
        .all(sinceNs, ...params, limit) as Row[];
}

/** Recent messages, optionally in one chat or with one handle. */
export function recent(q: URLSearchParams) {
    const since = parseSince(q.get("since"), 7 * 86_400_000);
    const limit = clamp(q.get("limit"), 50, 1, 500);
    const name = resolver();
    return withDb(chatDb(), db => {
        const where: string[] = [];
        const params: (string | number)[] = [];
        if (q.get("chatId")) { where.push("AND c.ROWID = ?"); params.push(Number(q.get("chatId"))); }
        if (q.get("handle")) { where.push("AND (h.id = ? OR c.chat_identifier = ?)"); params.push(q.get("handle")!, q.get("handle")!); }
        if (q.get("fromMe") === "false") where.push("AND m.is_from_me = 0");
        const rows = scan(db, toAppleNanos(since), where.join(" "), params, limit);
        const messages = rows.map(r => shape(r, name));
        return { since: since.toISOString(), count: messages.length, messages };
    });
}

/** Full-text search over text and decoded attributedBody (decoding happens here, so the scan is bounded by days). */
export function search(q: URLSearchParams) {
    const needle = fold(q.get("q")).trim();
    if (!needle) throw new Error("q is required");
    const since = parseSince(q.get("since"), 365 * 86_400_000);
    const limit = clamp(q.get("limit"), 50, 1, 500);
    const name = resolver();
    return withDb(chatDb(), db => {
        const rows = scan(db, toAppleNanos(since), "", [], 200_000);
        const hits: Message[] = [];
        for (const r of rows) {
            const text = messageText(r.text, r.body);
            if (!fold(text).includes(needle)) continue;
            hits.push(shape(r, name));
            if (hits.length >= limit) break;
        }
        return { since: since.toISOString(), scanned: rows.length, count: hits.length, messages: hits };
    });
}

/** Chats with last activity, participants and resolved names. */
export function chats(q: URLSearchParams) {
    const limit = clamp(q.get("limit"), 50, 1, 500);
    const filter = fold(q.get("q")).trim();
    const name = resolver();
    return withDb(chatDb(), db => {
        const rows = db.query(`
            SELECT c.ROWID id, c.chat_identifier ident, c.display_name name, c.service_name service,
                   max(m.date) last, count(m.ROWID) messages
            FROM chat c
            LEFT JOIN chat_message_join cmj ON cmj.chat_id = c.ROWID
            LEFT JOIN message m ON m.ROWID = cmj.message_id
            GROUP BY c.ROWID ORDER BY last DESC`).all() as { id: number; ident: string; name: string | null; service: string; last: number | null; messages: number }[];
        const parts = db.query(`SELECT chj.chat_id chat, h.id handle FROM chat_handle_join chj JOIN handle h ON h.ROWID = chj.handle_id`).all() as { chat: number; handle: string }[];
        const byChat = new Map<number, string[]>();
        for (const p of parts) (byChat.get(p.chat) ?? byChat.set(p.chat, []).get(p.chat)!).push(p.handle);
        const out = [];
        for (const r of rows) {
            const handles = byChat.get(r.id) ?? [];
            const participants = handles.map(h => ({ handle: h, name: name(h) }));
            const group = handles.length > 1 || /^chat\d+/.test(r.ident);
            const title = r.name || (group ? participants.map(p => p.name ?? p.handle).join(", ") : name(r.ident) ?? r.ident);
            if (filter && !fold(title).includes(filter) && !handles.some(h => fold(h).includes(filter))) continue;
            out.push({ id: r.id, identifier: r.ident, title, service: r.service, group, participants, messages: Number(r.messages), lastAt: stamp(fromApple(r.last)).at, lastAtLocal: stamp(fromApple(r.last)).atLocal });
            if (out.length >= limit) break;
        }
        return { total: rows.length, count: out.length, chats: out };
    });
}

/** One-time codes from incoming messages with the sender. */
export function codes(q: URLSearchParams) {
    const since = parseSince(q.get("since"), 86_400_000);
    const limit = clamp(q.get("limit"), 20, 1, 200);
    const name = resolver();
    return withDb(chatDb(), db => {
        const rows = scan(db, toAppleNanos(since), "AND m.is_from_me = 0", [], 5000);
        const out = [];
        for (const r of rows) {
            const text = messageText(r.text, r.body);
            const code = extractCode(text);
            if (!code) continue;
            out.push({ code, sender: r.handle, senderName: name(r.handle), ...stamp(fromApple(r.date)), service: r.service, text });
            if (out.length >= limit) break;
        }
        return { since: since.toISOString(), count: out.length, codes: out };
    });
}
