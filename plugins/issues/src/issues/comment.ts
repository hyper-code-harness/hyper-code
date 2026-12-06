/**
 * Adds a comment to an issue as the calling person or agent
 *
 * Assigned agents get the comment in their chat: always when a person wrote it, only on an @mention when an agent did.
 * @param opts.key Visible issue key such as `HYP-42`.
 * @param opts.body Markdown text.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Visible issue key such as `HYP-42`. */
    key: string;
    /** Markdown text. */
    body: string;
}): Promise<{ id: number; key: string; author: string; createdAt: string }> {
    const body = String(opts.body ?? "").trim();
    if (!body) throw new Error("issues.comment: body is required");
    const ref = await ctx.fns.issues.find({ key: opts.key });
    const actor = await ctx.fns.issues.actor({});
    const batchId = crypto.randomUUID();
    const row = (await ctx.fns.procs.db.transaction({ fn: async () => {
        const [c] = await ctx.fns.procs.db.select({
            sql: `INSERT INTO issues.comment (issue_id, author_type, author_id, body) VALUES (?, ?, ?, ?)
                  RETURNING id::int AS id, created_at AS "createdAt"`, params: [ref.id, actor.type, actor.id, body],
        }) as any[];
        await ctx.fns.issues.record({ issueId: ref.id, batchId, actor, events: [{ kind: "comment", data: { commentId: c.id, body } }] });
        await ctx.fns.procs.db.run({ sql: "UPDATE issues.issue SET updated_at = now() WHERE id = ?", params: [ref.id] });
        return c;
    } })) as { id: number; createdAt: string };
    await ctx.fns.issues.notify({ issueId: ref.id, batchId });
    ctx.fns.procs.events.refresh({ topic: "issues", reason: "comment" });
    return { id: row.id, key: ref.key, author: `${actor.type}:${actor.id}`, createdAt: row.createdAt };
}
