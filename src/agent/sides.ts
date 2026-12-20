/**
 * Lists active side chats belonging to a parent agent.
 *
 * Side chats are hidden forks (`visibility = 'hidden'`, `meta->>'kind' = 'side'`) that inherit
 * the parent's context and open on the parent's canvas without appearing in the main sidebar rail
 * or delegated team list.
 * @param opts.agentId Parent agent identifier.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Parent agent identifier. */
        agentId: string;
    },
): Promise<Array<{ id: string; title: string; model: string; runState: string; quote: string | null; messageId: string | null; createdAt: number; updatedAt: number }>> {
    const parentId = String(opts.agentId ?? "").trim();
    if (!parentId) return [];
    const rows = (await ctx.fns.procs.db.select({
        sql: `SELECT id, title, model, run_state, scratchpad, created_at, updated_at
              FROM agents
              WHERE visibility = 'hidden'
                AND archived_at IS NULL
                AND meta->>'kind' = 'side'
                AND COALESCE(
                    NULLIF(CASE WHEN visibility = 'hidden' AND meta->>'kind' = 'side' THEN scratchpad::jsonb->'side'->>'parentId' END, ''),
                    parent_id
                ) = ?
              ORDER BY created_at DESC`,
        params: [parentId],
    })) as any[];
    return rows.map(row => {
        let scratchpad: Record<string, any> = {};
        try {
            scratchpad = typeof row.scratchpad === "string" ? JSON.parse(row.scratchpad) : (row.scratchpad ?? {});
        } catch {
            /* malformed scratchpad is treated as empty */
            scratchpad = {};
        }
        const side = scratchpad.side && typeof scratchpad.side === "object" ? scratchpad.side : {};
        return {
            id: String(row.id),
            title: String(row.title ?? ""),
            model: String(row.model ?? ""),
            runState: String(row.run_state ?? "idle"),
            quote: typeof side.quote === "string" && side.quote.trim() ? side.quote : null,
            messageId: typeof side.messageId === "string" && side.messageId.trim() ? side.messageId : null,
            createdAt: Number(row.created_at ?? 0),
            updatedAt: Number(row.updated_at ?? 0),
        };
    });
}
