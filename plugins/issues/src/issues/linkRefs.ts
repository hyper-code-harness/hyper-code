/**
 * Turns the references in rendered comment HTML into chips: `@id` of a person or an agent → face and name,
 * `#KEY-12` (or a bare `KEY-12`) of an existing issue → a link that opens it
 *
 * Only text outside tags, `<code>`, `<pre>` and `<a>` is touched; unknown ids and keys stay plain text.
 * @param opts.html Rendered Markdown.
 * @param opts.host The view the issue drawer belongs to, as issues.opener takes it.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Rendered Markdown. */
    html: string;
    /** The view the issue drawer belongs to, as issues.opener takes it. */
    host?: { fn: string; params: Record<string, unknown> };
}): Promise<string> {
    const ico = ctx.fns.issues.icons({});
    const { esc } = ico;
    const parts = opts.html.split(/(<[^>]+>)/);
    const ids = new Set<string>(), keys = new Set<string>();
    let skip = 0;
    const textParts: number[] = [];
    parts.forEach((p, n) => {
        if (p.startsWith("<")) { if (/^<(code|pre|a)\b/i.test(p)) skip++; else if (/^<\/(code|pre|a)>/i.test(p)) skip = Math.max(0, skip - 1); return; }
        if (skip) return;
        textParts.push(n);
        for (const m of p.matchAll(/(^|[^\w@])@([a-z0-9][a-z0-9_.-]*)/gi)) ids.add(m[2]!.replace(/[.]+$/, ""));
        for (const m of p.matchAll(/#?\b([A-Za-z][A-Za-z0-9]{1,9}-\d+)\b/g)) keys.add(m[1]!.toUpperCase());
    });
    if (!ids.size && !keys.size) return opts.html;
    const idList = [...ids];
    const users = idList.length ? (await ctx.fns.procs.db.select({ sql: "SELECT id FROM users WHERE id IN (SELECT jsonb_array_elements_text(?::jsonb))", params: [JSON.stringify(idList)] }) as any[]).map(r => String(r.id)) : [];
    const agents = idList.length ? (await ctx.fns.procs.db.select({ sql: "SELECT id FROM agents WHERE id IN (SELECT jsonb_array_elements_text(?::jsonb))", params: [JSON.stringify(idList)] }) as any[]).map(r => String(r.id)) : [];
    const refOf = new Map<string, string>();
    for (const a of agents) refOf.set(a, `agent:${a}`);
    for (const u of users) refOf.set(u, `user:${u}`);
    const people = await ctx.fns.issues.people({ refs: [...refOf.values()] });
    const known = keys.size ? new Set((await ctx.fns.issues.select({ where: "issues.issue_key(p.key, p.legacy_hyp_through, i.number) IN (SELECT jsonb_array_elements_text(?::jsonb))", params: [JSON.stringify([...keys])], limit: 200 })).map(i => i.key)) : new Set<string>();
    for (const n of textParts) {
        parts[n] = parts[n]!
            .replace(/(^|[^\w@])@([a-z0-9][a-z0-9_.-]*?)(?=[.]*(?:[^a-z0-9_.-]|$))/gi, (all, pre, id) => {
                const ref = refOf.get(id);
                return ref ? `${pre}<span class="is-mention">${ico.actor(people[ref])}${esc(people[ref]!.name)}</span>` : all;
            })
            .replace(/#?\b([A-Za-z][A-Za-z0-9]{1,9}-\d+)\b/g, (all, k) => { const key = k.toUpperCase(); return known.has(key)
                ? `<a class="is-ref" ${ctx.fns.issues.opener({ key, host: opts.host })}>${esc(key)}</a>` : all; });
    }
    return parts.join("");
}
