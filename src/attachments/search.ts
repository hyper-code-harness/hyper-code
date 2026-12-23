/**
 * Finds chat files by name and by their extracted text (text files, PDFs), newest first within each rank.
 *
 * Every word of the query must occur (case-insensitive) in the file name or its text; a file whose name has all the
 * words ranks 2, one that matches only inside ranks 1. Only files a person attached to a message are searched, not
 * the images tools returned.
 * Returns a short snippet around the first match of the text. Used by the chat search API.
 * @param opts.q Words to find; quotes and BM25 operators are ignored.
 * @param opts.agentId Only files of this chat.
 * @param opts.limit Maximum files. @default 20 @minimum 1 @maximum 100
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Words to find; quotes and BM25 operators are ignored. */
        q: string;
        /** Only files of this chat. */
        agentId?: string;
        /** Maximum files. @default 20 @minimum 1 @maximum 100 */
        limit?: number;
    },
): Promise<Array<{ id: string; agentId: string; messageIdx: number; name: string; mimeType: string; size: number; ts: number; score: number; snippet: string }>> {
    const words = String(opts.q ?? "").replace(/\b(AND|OR|NOT)\b/g, " ").split(/[\s"'()]+/).map(w => w.trim()).filter(w => w.length >= 2).slice(0, 8);
    if (!words.length) return [];
    const limit = Math.max(1, Math.min(100, opts.limit ?? 20));
    const like = (w: string) => `%${w.replace(/[\\%_]/g, m => "\\" + m)}%`;
    const inName = words.map(() => "original_name ILIKE ?").join(" AND ");
    const inAny = words.map(() => "(original_name ILIKE ? OR extracted_text ILIKE ?)").join(" AND ");
    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT id, agent_id AS "agentId", message_idx AS "messageIdx", original_name AS name, mime_type AS "mimeType",
                     size_bytes AS size, created_at AS ts, CASE WHEN ${inName} THEN 2 ELSE 1 END AS score,
                     left(extracted_text, 200000) AS text
                FROM attachments
               WHERE message_idx IS NOT NULL AND kind <> 'tool' AND ${inAny}${opts.agentId ? " AND agent_id = ?" : ""}
               ORDER BY score DESC, created_at DESC
               LIMIT ?`,
        params: [...words.map(like), ...words.flatMap(w => [like(w), like(w)]), ...(opts.agentId ? [opts.agentId] : []), limit],
    }) as any[];
    const esc = (s: string) => s.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
    return rows.map(r => {
        const text = String(r.text ?? "");
        const lower = text.toLowerCase();
        const at = words.map(w => lower.indexOf(w.toLowerCase())).filter(i => i >= 0).sort((a, b) => a - b)[0];
        let snippet = esc(String(r.name));
        if (at != null) {
            const start = Math.max(0, at - 80);
            let part = esc(text.slice(start, at + 160).replace(/\s+/g, " "));
            for (const w of words) part = part.replace(new RegExp(esc(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), m => `<b>${m}</b>`);
            snippet = `${start > 0 ? "…" : ""}${part}…`;
        }
        return { id: String(r.id), agentId: String(r.agentId), messageIdx: Number(r.messageIdx), name: String(r.name), mimeType: String(r.mimeType), size: Number(r.size), ts: Number(r.ts), score: Number(r.score), snippet };
    });
}
