/**
 * List the open side chats of a chat, newest first.
 *
 * Use to show or reopen the side chats started beside one chat (its own and those started from inside them):
 * every side chat records the host chat whose canvas it opens on. Archived side chats are left out.
 * @param opts.agentId Host chat.
 * @param opts.limit Most side chats to return. @default 50 @minimum 1 @maximum 500
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Host chat. */
        agentId: string;
        /** Most side chats to return. @default 50 @minimum 1 @maximum 500 */
        limit?: number;
    },
): Promise<Array<{ id: string; title: string; runState: string; quote: string | null; createdAt: number }>> {
    const hostId = String(opts.agentId ?? "").trim();
    if (!hostId) return [];
    const limit = Math.max(1, Math.min(500, Math.floor(Number(opts.limit ?? 50)) || 50));
    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT id, title, run_state, scratchpad::jsonb->'side' AS side, created_at
              FROM agents
              WHERE archived_at IS NULL AND visibility = 'hidden' AND scratchpad::jsonb->'side'->>'hostId' = ?
              ORDER BY created_at DESC LIMIT ?`,
        params: [hostId, limit],
    }) as any[];
    return rows.map(row => {
        const side = typeof row.side === "string" ? JSON.parse(row.side) : (row.side ?? {});
        return {
            id: String(row.id),
            title: String(row.title ?? ""),
            runState: String(row.run_state ?? "idle"),
            quote: typeof side.quote === "string" && side.quote ? side.quote : null,
            createdAt: Number(row.created_at ?? 0),
        };
    });
}
