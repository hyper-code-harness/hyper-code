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
                sib.message_idx AS sibling_message_idx,
                sib.ordinal AS sibling_ordinal
            FROM message_branches mine
            JOIN message_branches sib ON sib.group_id = mine.group_id
            JOIN agents a ON a.id = sib.agent_id AND a.archived_at IS NULL
            WHERE mine.agent_id = ?
            ORDER BY mine.message_idx ASC, sib.ordinal ASC, sib.created_at ASC, sib.agent_id ASC
        `,
        params: [agentId],
    })) as Array<{
        my_idx: number | string;
        group_id: string;
        sibling_agent_id: string;
        sibling_message_idx: number | string;
        sibling_ordinal: number | string;
    }>;

    if (!rows.length) return {};

    // Deduplicate by ordinal so inherited sub-forks sharing a branch choice do not duplicate slots.
    const grouped = new Map<number, { groupId: string; byOrdinal: Map<number, { agentId: string; messageIdx: number }> }>();
    for (const row of rows) {
        const myIdx = Number(row.my_idx);
        let entry = grouped.get(myIdx);
        if (!entry) {
            entry = { groupId: String(row.group_id), byOrdinal: new Map() };
            grouped.set(myIdx, entry);
        }
        const ordinal = Number(row.sibling_ordinal);
        const candidate = {
            agentId: String(row.sibling_agent_id),
            messageIdx: Number(row.sibling_message_idx),
        };
        if (!entry.byOrdinal.has(ordinal) || (candidate.agentId === agentId && candidate.messageIdx === myIdx)) {
            entry.byOrdinal.set(ordinal, candidate);
        }
    }

    const out: Record<number, types.session.MessageBranch> = {};
    for (const [myIdx, entry] of grouped) {
        const branches = [...entry.byOrdinal.values()];
        if (branches.length < 2) continue;
        const pos = branches.findIndex(b => b.agentId === agentId && b.messageIdx === myIdx);
        if (pos < 0) continue;
        out[myIdx] = {
            groupId: entry.groupId,
            current: pos + 1,
            total: branches.length,
            prevAgentId: pos > 0 ? branches[pos - 1]!.agentId : null,
            nextAgentId: pos < branches.length - 1 ? branches[pos + 1]!.agentId : null,
            branches,
        };
    }
    return out;
}
