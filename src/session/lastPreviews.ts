/**
 * Returns a one-line preview of the latest visible message for many chats at once
 *
 * Reads the newest user or assistant event of each agent in one indexed query and strips Markdown marks. Use for chat lists; chats without messages are absent from the result.
 * @param opts.ids Agent ids to look up.
 * @param opts.maxLength Maximum characters in one preview. @default 120 @minimum 1 @maximum 300
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent ids to look up. */
        ids: string[];
        /** Maximum characters in one preview. @default 120 @minimum 1 @maximum 300 */
        maxLength?: number;
    },
): Promise<Record<string, { role: "user" | "assistant"; text: string }>> {
    if (!opts.ids.length) return {};
    const max = Math.max(1, Math.min(300, opts.maxLength ?? 120));
    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT a.id, e.type, e.payload
              FROM (VALUES ${opts.ids.map(() => "(?)").join(", ")}) AS a(id)
              CROSS JOIN LATERAL (
                  SELECT type, left(payload, 4000) AS payload FROM events
                  WHERE agent_id = a.id AND type IN ('user', 'assistant')
                  ORDER BY idx DESC LIMIT 1
              ) e`,
        params: opts.ids,
    }) as Array<{ id: string; type: "user" | "assistant"; payload: string }>;
    const result: Record<string, { role: "user" | "assistant"; text: string }> = {};
    for (const row of rows) {
        // The payload is cut in SQL, so the text is taken from the JSON prefix instead of parsing the whole object.
        const raw = /"text"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(row.payload)?.[1];
        if (!raw) continue;
        let text: string;
        try { text = JSON.parse(`"${raw.replace(/\\u[0-9a-fA-F]{0,3}$/, "")}"`); } catch { continue; }
        const line = text
            .replace(/```[^\n]*\n?/g, " ")
            .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
            .replace(/^\s*(?:#{1,6}|>|[-*])\s+/gm, "")
            .replace(/\*\*|__|`/g, "")
            .replace(/\s+/g, " ")
            .trim();
        if (line) result[row.id] = { role: row.type, text: line.length > max ? `${Array.from(line).slice(0, max - 1).join("")}…` : line };
    }
    return result;
}
