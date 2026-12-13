/**
 * Rows of the reference popup of the comment box: `@` lists people and agents, `#` lists issues
 *
 * Each row carries `data-insert` — the text that replaces `@query` / `#query` in the box: `@<id>` for a person or
 * an agent, `#KEY-12` for an issue.
 * @param opts.q Text typed after the trigger; empty lists people and recent agents, or recent issues.
 * @param opts.kind `people` (after `@`) or `issues` (after `#`). @default people
 * @param opts.key Issue being commented on; it is not offered as a reference to itself.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Text typed after the trigger; empty lists people and recent agents, or recent issues. */
    q?: string;
    /** `people` (after `@`) or `issues` (after `#`). @default people */
    kind?: "people" | "issues";
    /** Issue being commented on; it is not offered as a reference to itself. */
    key?: string;
} = {}): Promise<string> {
    const ico = ctx.fns.issues.icons({});
    const { esc } = ico;
    const q = String(opts.q ?? "").trim();
    const like = `%${q}%`;
    if (opts.kind === "issues") {
        const keyLike = /^[a-z][a-z0-9]{0,9}-?\d*$/i.test(q);
        const issues = await ctx.fns.issues.select({
            where: `i.archived_at IS NULL AND (? = '' OR i.title ILIKE ? OR (issues.issue_key(p.key, p.legacy_hyp_through, i.number)) ILIKE ?)` + (opts.key ? ` AND (issues.issue_key(p.key, p.legacy_hyp_through, i.number)) <> ?` : ""),
            params: [q, like, keyLike ? `${q}%` : like, ...(opts.key ? [opts.key.toUpperCase()] : [])], limit: 8,
        });
        return issues.map(i => `<button type="button" class="is-opt" role="option" data-option data-insert="#${esc(i.key)}">${ico.status(i.category)}<span class="is-key">${esc(i.key)}</span><span class="is-opt-name">${esc(i.title)}</span></button>`).join("")
            || `<div class="is-opt-none">No issue matches “${esc(q)}”</div>`;
    }
    const users = await ctx.fns.procs.db.select({
        sql: `SELECT id FROM users WHERE disabled_at IS NULL AND (? = '' OR name ILIKE ? OR email ILIKE ? OR id ILIKE ?) ORDER BY name LIMIT 6`,
        params: [q, like, like, like],
    }) as any[];
    const agents = q
        ? (await ctx.fns.agent.search({ query: q, limit: 6 })).map((a: any) => String(a.id))
        : (await ctx.fns.procs.db.select({
            sql: "SELECT id FROM agents WHERE archived_at IS NULL AND visibility <> 'hidden' AND title IS NOT NULL AND title <> '' ORDER BY last_message_at DESC NULLS LAST LIMIT 5", params: [],
        }) as any[]).map(a => String(a.id));
    const refs = [...users.map(u => `user:${u.id}`), ...agents.map(a => `agent:${a}`)];
    const people = await ctx.fns.issues.people({ refs });
    const row = (insert: string, inner: string) => `<button type="button" class="is-opt" role="option" data-option data-insert="${esc(insert)}">${inner}</button>`;
    const rows = [
        ...refs.map(r => { const p = people[r]!; return row(`@${r.slice(r.indexOf(":") + 1)}`, `${ico.actor(p)}<span class="is-opt-name">${esc(p.name)}</span><span class="is-muted">${p.kind === "agent" ? "agent" : "person"}</span>`); }),
    ];
    return rows.join("") || `<div class="is-opt-none">Nothing matches “${esc(q)}”</div>`;
}
