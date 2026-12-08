/**
 * Kinds of memory records (memory v2): the seven suggested ones and every kind already in use, with counts
 *
 * `kind` is a free string. Before inventing a new one, look here and reuse a kind that fits, so the same thing
 * is not called three names. Suggested: how-to (steps to do something), rule (what to do or never do),
 * fact (how something is), decision (a choice with its why), pitfall (a trap and how to avoid it),
 * preference (how the person likes things done), code (a snippet that worked).
 * @param opts.level Count only this level.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Count only this level. */
        level?: "project" | "user" | "system";
    },
): Promise<Array<{ kind: string; suggested: boolean; description: string | null; count: number }>> {
    const SUGGESTED: Record<string, string> = {
        "how-to": "steps to do something",
        "rule": "what to do or never do",
        "fact": "how something is: where things are, numbers, links",
        "decision": "a choice that was made, with its why",
        "pitfall": "a trap that was hit and how to avoid it",
        "preference": "how the person likes things done",
        "code": "a snippet that worked: the code in a fenced block, what it does and when to use it",
    };
    const s = await ctx.fns.memory.scope({});
    const where = ["status = 'active'", "(level = 'system' or (level = 'project' and project_id = ?) or (level = 'user' and user_id = ?))"];
    const params: any[] = [s.projectId, s.userId];
    if (opts.level) { where.push("level = ?"); params.push(opts.level); }
    const rows: any[] = await ctx.fns.procs.db.select({ sql: `select kind, count(*)::int as n from memories where ${where.join(" and ")} group by kind`, params });
    const counts = new Map(rows.map(r => [String(r.kind), Number(r.n)]));
    const out: Array<{ kind: string; suggested: boolean; description: string | null; count: number }> = Object.entries(SUGGESTED).map(([kind, description]) => ({ kind, suggested: true, description, count: counts.get(kind) ?? 0 }));
    for (const [kind, count] of counts) if (!(kind in SUGGESTED)) out.push({ kind, suggested: false, description: null, count });
    return out.sort((a, b) => Number(b.suggested) - Number(a.suggested) || b.count - a.count || a.kind.localeCompare(b.kind));
}
