/**
 * Removes a link between two issues
 * @param opts.from First issue key.
 * @param opts.to Second issue key.
 * @param opts.kind blocks, duplicates or relates.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** First issue key. */
    from: string;
    /** Second issue key. */
    to: string;
    /** blocks, duplicates or relates. */
    kind: "blocks" | "duplicates" | "relates";
}): Promise<{ removed: boolean }> {
    const a = await ctx.fns.issues.find({ key: opts.from }), b = await ctx.fns.issues.find({ key: opts.to });
    const [x, y] = opts.kind === "relates" && a.id > b.id ? [b, a] : [a, b];
    const actor = await ctx.fns.issues.actor({});
    const batchId = crypto.randomUUID();
    const removed = (await ctx.fns.procs.db.transaction({ fn: async () => {
        const r = await ctx.fns.procs.db.select({ sql: "DELETE FROM issues.issue_link WHERE from_id = ? AND to_id = ? AND kind = ? RETURNING 1", params: [x.id, y.id, opts.kind] });
        if (!r.length) return false;
        await ctx.fns.issues.record({ issueId: a.id, batchId, actor, events: [{ kind: "link.remove", data: { kind: opts.kind, key: b.key } }] });
        await ctx.fns.issues.record({ issueId: b.id, batchId, actor, events: [{ kind: "link.remove", data: { kind: opts.kind, key: a.key } }] });
        return true;
    } })) as boolean;
    return { removed };
}
