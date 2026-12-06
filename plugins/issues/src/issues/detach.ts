/**
 * Removes attached files from an issue's folder and notes it in the issue history
 * @param opts.key Visible issue key such as `HYP-42`.
 * @param opts.names File names as `issues.attachments` lists them.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Visible issue key such as `HYP-42`. */
    key: string;
    /** File names as `issues.attachments` lists them. */
    names: string[];
}): Promise<string[]> {
    const { unlink } = await import("node:fs/promises");
    const { join, basename } = await import("node:path");
    const ref = await ctx.fns.issues.find({ key: opts.key });
    const dir = await ctx.fns.issues.attachmentDir({ key: ref.key });
    const removed: string[] = [];
    for (const raw of opts.names ?? []) {
        const name = basename(String(raw));
        if (!name || name !== raw || name.startsWith(".")) continue;
        if (await unlink(join(dir, name)).then(() => true, () => false)) removed.push(name);
    }
    if (!removed.length) return [];
    const actor = await ctx.fns.issues.actor({});
    await ctx.fns.issues.record({ issueId: ref.id, batchId: crypto.randomUUID(), actor, events: removed.map(name => ({ kind: "attachment.remove", data: { name } })) });
    await ctx.fns.procs.db.run({ sql: "UPDATE issues.issue SET updated_at = now() WHERE id = ?", params: [ref.id] });
    ctx.fns.procs.events.refresh({ topic: "issues", reason: "detach" });
    return removed;
}
