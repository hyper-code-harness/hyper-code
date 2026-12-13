/**
 * Tells assigned agents about one change batch of an issue, in their chats, at most once per batch
 *
 * Rules: an agent never gets its own change; a newly assigned agent gets the full issue; a removed agent is told it
 * is off the issue; on a comment by a person every assigned agent gets it, on a comment by an agent only the agents
 * it @mentions do; an @mentioned agent that is not assigned gets the comment too; closing the issue tells the assigned agents. Delivery is keyed by batch and agent, so a retry does
 * not wake an agent twice.
 * @param opts.issueId Internal issue id.
 * @param opts.batchId The change batch to report.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Internal issue id. */
    issueId: number;
    /** The change batch to report. */
    batchId: string;
}): Promise<{ sent: string[] }> {
    const db = ctx.fns.procs.db;
    const events = await db.select({
        sql: `SELECT actor_type AS "actorType", actor_id AS "actorId", kind, data FROM issues.issue_event
               WHERE issue_id = ? AND batch_id = ?::uuid ORDER BY id`, params: [opts.issueId, opts.batchId],
    }) as Array<{ actorType: string; actorId: string; kind: string; data: any }>;
    if (!events.length) return { sent: [] };
    const actor = `${events[0]!.actorType}:${events[0]!.actorId}`;
    const [issue] = await ctx.fns.issues.select({ where: "i.id = ?", params: [opts.issueId] });
    if (!issue) return { sent: [] };
    const assigned = issue.assignees.filter(a => a.startsWith("agent:")).map(a => a.slice(6));
    const added = new Set(events.filter(e => e.kind === "assignee.add").map(e => String(e.data.who)).filter(w => w.startsWith("agent:")).map(w => w.slice(6)));
    const removed = events.filter(e => e.kind === "assignee.remove").map(e => String(e.data.who)).filter(w => w.startsWith("agent:")).map(w => w.slice(6));
    const comment = events.find(e => e.kind === "comment");
    const closed = events.some(e => e.kind === "status" && (e.data.category === "done" || e.data.category === "canceled"));
    const link = ctx.fns.rpc.url({ fn: "issues.gridView", params: { project: issue.key.split("-")[0], open: issue.key } });

    const messages = new Map<string, string>();
    for (const id of added) messages.set(id, [
        `You are assigned to issue ${issue.key}: ${issue.title}`,
        `Status: ${issue.status} · priority ${issue.priority}${issue.labels.length ? ` · labels ${issue.labels.join(", ")}` : ""}${issue.dueAt ? ` · due ${issue.dueAt}` : ""}`,
        "", issue.body || "(no description)", "",
        `Work on it with ctx.fns.issues.* — comment({ key: "${issue.key}", body }), update({ key, status }); when finished move it to the review status ("In Review"). Page: ${link}`,
    ].join("\n"));
    for (const id of removed) messages.set(id, `You were removed from issue ${issue.key}: ${issue.title}. Stop working on it.`);
    if (comment) {
        const body = String(comment.data.body ?? "");
        const mentions = new Set([...body.matchAll(/@([a-z0-9_-]+)/gi)].map(m => m[1]!));
        for (const id of assigned) {
            if (added.has(id) || (actor.startsWith("agent:") && !mentions.has(id))) continue;
            messages.set(id, `Comment on ${issue.key} (${issue.title}) from ${actor}:\n\n${body}`);
        }
        // An @mentioned agent that is not assigned still gets the comment, once.
        const others = [...mentions].filter(id => !assigned.includes(id));
        const known = others.length ? (await db.select({ sql: "SELECT id FROM agents WHERE id IN (SELECT jsonb_array_elements_text(?::jsonb))", params: [JSON.stringify(others)] }) as any[]).map(r => String(r.id)) : [];
        for (const id of known) messages.set(id, `You were mentioned in a comment on ${issue.key} (${issue.title}) by ${actor}:\n\n${body}\n\nReply with ctx.fns.issues.comment({ key: "${issue.key}", body }). Page: ${link}`);
    }
    if (closed) for (const id of assigned) if (!messages.has(id)) messages.set(id, `Issue ${issue.key} (${issue.title}) is now ${issue.status}.`);
    if (actor.startsWith("agent:")) messages.delete(actor.slice(6));

    const sent: string[] = [];
    for (const [to, text] of messages) {
        const r = await ctx.fns.agent.deliver({
            to, type: "issue", text, key: `issues:${opts.batchId}:${to}`, source: "issues", author: actor, wake: "now",
        }).catch(() => null);
        if (r?.delivered) sent.push(to);
        if (added.has(to)) await db.run({
            sql: `UPDATE issues.issue_assignee SET notified_at = now(), updated_at = now()
                   WHERE issue_id = ? AND assignee_type = 'agent' AND assignee_id = ?`, params: [opts.issueId, to],
        });
    }
    return { sent };
}
