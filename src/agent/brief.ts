/**
 * Reads the few facts an agent's face or list row is drawn from: title, icon, model, whether it runs, its project.
 *
 * Use where a drawing shows another agent — the sender of an agent message, a row in a list — and hand the result
 * to w.avatar or w.agentRow, which read nothing themselves (docs/draw-functions.md). Archived agents are found
 * too; an id nobody has gives null.
 * @param opts.id Agent id.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Agent id. */
    id: string;
}): Promise<{ id: string; title: string; icon: string; model: string; running: boolean; project: string | null } | null> {
    const row = ((await ctx.fns.procs.db.select({
        sql: "SELECT a.id, a.title, a.icon, a.model, a.run_state, p.title AS project FROM agents a LEFT JOIN projects p ON p.id = a.project_id WHERE a.id = ?",
        params: [String(opts.id ?? "")],
    })) as any[])[0];
    if (!row) return null;
    return {
        id: String(row.id), title: String(row.title ?? ""), icon: String(row.icon ?? ""), model: String(row.model ?? ""),
        running: !!row.run_state && row.run_state !== "idle",
        project: row.project ? String(row.project) : null,
    };
}
