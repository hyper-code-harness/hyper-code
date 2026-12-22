/**
 * List the agents whose prompt settings an agent shares: itself, then its parents while it is a fork.
 *
 * A fork (/fork, a hidden /btw fork) sends its parent's system prompt byte for byte so its first request reads
 * the parent's prompt cache; per-agent settings and folds that shape the prompt are looked up along this list.
 * The walk stops at a delegated team member (visibility team), which keeps its own prompt, and at 10 hops.
 * @param opts.agentId Agent whose lineage is listed, first in the result.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose lineage is listed, first in the result. */
        agentId: string;
    },
): Promise<string[]> {
    const rows = (await ctx.fns.procs.db.select({
        sql: `WITH RECURSIVE chain(id, parent_id, visibility, depth) AS (
                  SELECT id, parent_id, visibility, 0 FROM agents WHERE id = ?
                  UNION ALL
                  SELECT a.id, a.parent_id, a.visibility, c.depth + 1 FROM agents a JOIN chain c ON a.id = c.parent_id
                  WHERE c.visibility IS DISTINCT FROM 'team' AND c.depth < 10)
              SELECT id FROM chain ORDER BY depth`,
        params: [opts.agentId],
    }).catch(() => [])) as any[];
    const ids = rows.map((r: any) => String(r.id));
    return ids.length ? ids : [opts.agentId];
}
