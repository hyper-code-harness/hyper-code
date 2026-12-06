/**
 * Links two issues: `blocks`, `duplicates` or `relates`
 *
 * `relates` is symmetric and stored once; a reverse `blocks` is refused; marking a duplicate moves it to the first
 * canceled status. Both issues get a history row.
 * @param opts.from Issue that blocks / is the duplicate / relates.
 * @param opts.to The other issue.
 * @param opts.kind blocks, duplicates or relates.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Issue that blocks / is the duplicate / relates. */
    from: string;
    /** The other issue. */
    to: string;
    /** blocks, duplicates or relates. */
    kind: "blocks" | "duplicates" | "relates";
}): Promise<{ from: string; to: string; kind: string; created: boolean }> {
    if (!["blocks", "duplicates", "relates"].includes(opts.kind)) throw new Error("issues.link: kind must be blocks, duplicates or relates");
    const a = await ctx.fns.issues.find({ key: opts.from }), b = await ctx.fns.issues.find({ key: opts.to });
    if (a.id === b.id) throw new Error("issues.link: an issue cannot link to itself");
    const [x, y] = opts.kind === "relates" && a.id > b.id ? [b, a] : [a, b];
    const actor = await ctx.fns.issues.actor({});
    const batchId = crypto.randomUUID();
    const created = (await ctx.fns.procs.db.transaction({ fn: async () => {
        if (opts.kind === "blocks") {
            const reverse = await ctx.fns.procs.db.select({ sql: "SELECT 1 FROM issues.issue_link WHERE from_id = ? AND to_id = ? AND kind = 'blocks'", params: [b.id, a.id] });
            if (reverse.length) throw new Error(`issues.link: ${b.key} already blocks ${a.key}`);
        }
        const r = await ctx.fns.procs.db.select({ sql: "INSERT INTO issues.issue_link (from_id, to_id, kind) VALUES (?, ?, ?) ON CONFLICT DO NOTHING RETURNING 1", params: [x.id, y.id, opts.kind] });
        if (!r.length) return false;
        await ctx.fns.issues.record({ issueId: a.id, batchId, actor, events: [{ kind: "link.add", data: { kind: opts.kind, direction: "out", key: b.key } }] });
        await ctx.fns.issues.record({ issueId: b.id, batchId, actor, events: [{ kind: "link.add", data: { kind: opts.kind, direction: "in", key: a.key } }] });
        return true;
    } })) as boolean;
    if (created && opts.kind === "duplicates") {
        const canceled = a.statuses.find(s => s.category === "canceled");
        if (canceled && a.status !== canceled.name) await ctx.fns.issues.update({ key: a.key, status: canceled.name });
    }
    if (created) ctx.fns.procs.events.refresh({ topic: "issues", reason: "link" });
    return { from: a.key, to: b.key, kind: opts.kind, created };
}
