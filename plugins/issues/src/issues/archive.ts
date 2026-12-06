/**
 * Archives an issue (nothing is deleted): it disappears from lists but keeps its key, links and history
 * @param opts.key Visible issue key such as `HYP-42`.
 * @param opts.restore Bring it back instead. @default false
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Visible issue key such as `HYP-42`. */
    key: string;
    /** Bring it back instead. @default false */
    restore?: boolean;
}): Promise<{ key: string; archived: boolean }> {
    const ref = await ctx.fns.issues.find({ key: opts.key });
    const actor = await ctx.fns.issues.actor({});
    const archived = !opts.restore;
    if ((ref.archivedAt != null) === archived) return { key: ref.key, archived };
    await ctx.fns.procs.db.transaction({ fn: async () => {
        await ctx.fns.procs.db.run({ sql: `UPDATE issues.issue SET archived_at = ${archived ? "now()" : "NULL"}, updated_at = now() WHERE id = ?`, params: [ref.id] });
        await ctx.fns.issues.record({ issueId: ref.id, batchId: crypto.randomUUID(), actor, events: [{ kind: archived ? "archived" : "restored" }] });
    } });
    ctx.fns.procs.events.refresh({ topic: "issues", reason: "archive" });
    return { key: ref.key, archived };
}
