/**
 * Saves the current user's manual order of pinned chats.
 *
 * The order is shared by the global menu, the mobile list and the Dock's default order. Ids that are not pinned are
 * ignored; pinned chats missing from the list keep their relative order after the listed ones.
 * @param opts.agentIds Pinned chat ids in the wanted order.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Pinned chat ids in the wanted order. */
        agentIds: string[];
    },
): Promise<string[]> {
    const db = ctx.fns.procs.db;
    const userId = await ctx.fns.auth.viewerId({});
    const current = await ctx.fns.auth.pinnedIds({});
    const order = [...new Set([...opts.agentIds.map(String).filter(id => current.has(id)), ...current])];
    if (!order.length) return order;
    const values = order.map(() => "(?::text, ?::integer)").join(", ");
    const params = order.flatMap((id, index) => [id, index + 1]);
    // One statement, so a reader never sees half of a new order.
    if (userId) await db.run({
        sql: `UPDATE user_agent_state s SET pin_order = o.n FROM (VALUES ${values}) AS o(id, n) WHERE s.user_id = ? AND s.agent_id = o.id AND s.pinned`,
        params: [...params, userId],
    });
    // Before the switch to users the kv value is the sort key: 1..n here, the time of pinning (always larger) for new pins.
    else await db.run({ sql: `UPDATE kv SET value = o.n::text FROM (VALUES ${values}) AS o(id, n) WHERE kv.key = 'mobile-pin-agent:' || o.id`, params });
    return order;
}
