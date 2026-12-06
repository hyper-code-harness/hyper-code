/**
 * The rows of the assignee search: people and agents matching what was typed, each with its face
 *
 * Read-only, served at GET /issues/people?q=&key= to the search box of the issue form and of the issue's properties as the person types.
 * In the form a row adds a chip (`issues.personChip`, carried in a `<template>`); with `key` it assigns right away.
 * @param opts.q Typed text; empty lists the people and the most recently active agents.
 * @param opts.key Issue to assign to directly (the issue view's properties); omitted means the form.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Typed text; empty lists the people and the most recently active agents. */
    q?: string;
    /** Issue to assign to directly (the issue view's properties); omitted means the form. */
    key?: string;
} = {}): Promise<string> {
    const ico = ctx.fns.issues.icons({});
    const { esc } = ico;
    const q = String(opts.q ?? "").trim();
    const users = await ctx.fns.procs.db.select({
        sql: `SELECT id FROM users WHERE disabled_at IS NULL AND (? = '' OR name ILIKE ? OR email ILIKE ? OR id ILIKE ?) ORDER BY name LIMIT 8`,
        params: [q, `%${q}%`, `%${q}%`, `%${q}%`],
    }) as any[];
    const agents = q
        ? (await ctx.fns.agent.search({ query: q, limit: 10 })).map((a: any) => String(a.id))
        : (await ctx.fns.procs.db.select({
            sql: "SELECT id FROM agents WHERE archived_at IS NULL AND visibility <> 'hidden' AND title IS NOT NULL AND title <> '' ORDER BY last_message_at DESC NULLS LAST LIMIT 10", params: [],
        }) as any[]).map(a => String(a.id));
    const refs = [...users.map(u => `user:${u.id}`), ...agents.map(a => `agent:${a}`)];
    const people = await ctx.fns.issues.people({ refs });
    const assigned = opts.key ? new Set((await ctx.fns.issues.get({ key: opts.key })).assignees) : new Set<string>();
    const csrf = `hx-headers='js:{"x-csrf-token": document.querySelector("meta[name=csrf-token]")?.content || ""}'`;
    const rows = refs.filter(r => !assigned.has(r)).map(r => {
        const p = people[r]!;
        const inner = `${ico.actor(p)}<span class="is-opt-name">${esc(p.name)}</span><span class="is-muted">${p.kind === "agent" ? "agent" : "person"}</span>`;
        return opts.key
            ? `<button type="button" class="is-opt" role="option" data-option name="addAssignees" value="${esc(r)}" hx-post="/issues/${esc(opts.key)}/update" hx-swap="none" ${csrf}>${inner}</button>`
            : `<button type="button" class="is-opt" role="option" data-option data-pick="${esc(r)}">${inner}<template>${ctx.fns.issues.personChip({ person: p })}</template></button>`;
    });
    return rows.join("") || `<div class="is-opt-none">No one matches “${esc(q)}”</div>`;
}
