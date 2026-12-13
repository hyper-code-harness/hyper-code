/**
 * Finds an issue by its visible key and returns the raw row with its project settings
 *
 * Throws when the key is malformed or names no issue.
 * @param opts.key Visible issue key such as `HYP-42`.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Visible issue key such as `HYP-42`. */
    key: string;
}): Promise<{ id: number; projectId: string; key: string; status: string; statuses: types.issues.StatusDef[]; title: string; body: string; archivedAt: string | null }> {
    const m = /^([A-Za-z][A-Za-z0-9]{1,9})-(\d+)$/.exec(String(opts.key ?? "").trim());
    if (!m) throw new Error(`issues: bad issue key ${opts.key} — expected like HYP-42`);
    const number = Number(m[2]);
    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT i.id::int AS id, i.project_id AS "projectId", issues.issue_key(p.key, p.legacy_hyp_through, i.number) AS key, i.status, p.statuses,
                     i.title, i.body, i.archived_at AS "archivedAt"
                FROM issues.issue i JOIN issues.project p ON p.project_id = i.project_id
               WHERE i.number = ? AND issues.issue_key(p.key, p.legacy_hyp_through, i.number) = ?`,
        params: [number, `${m[1]!.toUpperCase()}-${number}`],
    }) as any[];
    if (!rows[0]) throw new Error(`issues: no issue ${opts.key}`);
    return rows[0];
}
