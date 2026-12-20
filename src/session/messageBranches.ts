/**
 * Load all active message branch groups for an agent in one query.
 *
 * Returns a map keyed by this agent's messageIdx for every message that belongs
 * to a branch group with at least two active (non-archived) sibling sessions.
 * @param opts.agentId Agent identifier whose transcript branches are loaded.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent identifier whose transcript branches are loaded. */
        agentId: string;
    },
): Promise<Record<number, types.session.MessageBranch>> {
    const agentId = String(opts.agentId ?? "");
    if (!agentId) return {};

    const rows = (await ctx.fns.procs.db.select({
        sql: `
            SELECT
                mine.message_idx AS my_idx,
                mine.group_id AS group_id,
                sib.agent_id AS sibling_agent_id,
                sib.message_idx AS sibling_message_idx
            FROM message_branches mine
            JOIN message_branches sib ON sib.group_id = mine.group_id
            JOIN agents a ON a.id = sib.agent_id AND a.archived_at IS NULL
            WHERE mine.agent_id = ?
            ORDER BY mine.message_idx ASC, sib.ordinal ASC, sib.created_at ASC, sib.agent_id ASC
        `,
        params: [agentId],
    })) as Array<{ my_idx: number | string; group_id: string; sibling_agent_id: string; sibling_message_idx: number | string }>;

    if (!rows.length) return {};

    const grouped = new Map<number, { groupId: string; branches: Array<{ agentId: string; messageIdx: number }> }>();
    for (const row of rows) {
        const myIdx = Number(row.my_idx);
        let entry = grouped.get(myIdx);
        if (!entry) {
            entry = { groupId: String(row.group_id), branches: [] };
            grouped.set(myIdx, entry);
        }
        entry.branches.push({
            agentId: String(row.sibling_agent_id),
            messageIdx: Number(row.sibling_message_idx),
        });
    }

    const out: Record<number, types.session.MessageBranch> = {};
    for (const [myIdx, entry] of grouped) {
        if (entry.branches.length < 2) continue;
        const pos = entry.branches.findIndex(b => b.agentId === agentId && b.messageIdx === myIdx);
        if (pos < 0) continue;
        out[myIdx] = {
            groupId: entry.groupId,
            current: pos + 1,
            total: entry.branches.length,
            prevAgentId: pos > 0 ? entry.branches[pos - 1]!.agentId : null,
            nextAgentId: pos < entry.branches.length - 1 ? entry.branches[pos + 1]!.agentId : null,
            branches: entry.branches,
        };
    }
    return out;
}
