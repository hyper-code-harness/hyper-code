/**
 * Lists the agent's active folds: range, cleanup id, size, summary and constraints
 * @param opts.agentId Agent whose folds are listed.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose folds are listed. */
        agentId: string;
    },
): Promise<Array<{ range: string; cleanup: string; tokens: number; summary: string; lesson: string | null; constraints: string | null }>> {
    const rows = await ctx.fns.procs.db.select({ sql: "SELECT cleanup_id, from_idx, to_idx, tokens, summary, lesson, constraints FROM agent_folds WHERE agent_id = ? AND undone_at IS NULL ORDER BY from_idx", params: [opts.agentId] }) as any[];
    return rows.map((r: any) => ({ range: `#${r.from_idx}-#${r.to_idx}`, cleanup: `cl-${r.cleanup_id}`, tokens: Number(r.tokens), summary: String(r.summary), lesson: r.lesson ?? null, constraints: r.constraints ?? null }));
}
