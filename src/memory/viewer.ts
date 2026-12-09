/**
 * Shows memory records (memory v2) as a page: filters by level, project, kind and status, words search, counters
 *
 * The canvas viewer of the new memory: a table of records (key, kind, level, title, rating, reads, comments, who
 * changed it and when), each key a link to memory.entry. An agent sees its project and system; a person sees every
 * project and system, narrowed with `project`. Open it with canvas.show({ args: { fn: "memory.viewer", params: {} } }).
 * @view
 * @live memory
 * @param opts.project Project id or slug; for an agent its own project by default, for a person all projects.
 * @param opts.level Only this level.
 * @param opts.kind Only this kind.
 * @param opts.q Words to search in key, title, summary and text.
 * @param opts.obsolete Show obsolete records too. @default false
 * @param opts.sort Order: updated (default), reads, rating or key.
 * @param opts.limit Maximum rows. @default 200 @minimum 1 @maximum 1000
 */
export default async function (ctx: Context, session: Session | null, opts: {
    /** Project id or slug; for an agent its own project by default, for a person all projects. */
    project?: string;
    /** Only this level. */
    level?: "project" | "user" | "system";
    /** Only this kind. */
    kind?: string;
    /** Words to search in key, title, summary and text. */
    q?: string;
    /** Show obsolete records too. @default false */
    obsolete?: boolean;
    /** Order: updated (default), reads, rating or key. */
    sort?: "updated" | "reads" | "rating" | "key";
    /** Maximum rows. @default 200 @minimum 1 @maximum 1000 */
    limit?: number;
}): Promise<string> {
    const w = ctx.fns.w;
    const esc = (text: string) => w.escape({ text });
    const db = ctx.fns.procs.db;
    const agentId: string | undefined = (session as any)?.agentId;
    // No such project, or an agent without one: an id no project has, so only system records match. It must be
    // text Postgres accepts — a NUL byte here failed the whole page with "invalid byte sequence".
    const NO_PROJECT = "(none)";
    let projectId: string | null = null;
    if (opts.project) {
        const p: any[] = await db.select({ sql: "select id from projects where id = ? or slug = ?", params: [opts.project, opts.project] });
        projectId = p[0]?.id ?? NO_PROJECT;
    } else if (agentId) {
        const a: any[] = await db.select({ sql: "select project_id from agents where id = ?", params: [agentId] });
        projectId = a[0]?.project_id ?? NO_PROJECT;
    }
    const where: string[] = [], params: any[] = [];
    if (projectId) { where.push("(m.level = 'system' or m.project_id = ?)"); params.push(projectId); }
    if (!opts.obsolete) where.push("m.status = 'active'");
    if (opts.level) { where.push("m.level = ?"); params.push(opts.level); }
    if (opts.kind) { where.push("m.kind = ?"); params.push(opts.kind); }
    if (opts.q && opts.q.trim()) {
        where.push("(m.key ilike ? or m.title ilike ? or m.summary ilike ? or m.memory ilike ?)");
        const like = "%" + opts.q.trim().replace(/[%_\\]/g, (c: string) => "\\" + c) + "%";
        params.push(like, like, like, like);
    }
    const order = { updated: "m.updated_at desc", reads: "m.read_count desc, m.updated_at desc", rating: "m.rating desc, m.updated_at desc", key: "m.key" }[opts.sort ?? "updated"] ?? "m.updated_at desc";
    const limit = Math.min(Math.max(Number(opts.limit ?? 200) || 200, 1), 1000);
    const rows: any[] = await db.select({
        sql: `select m.id, m.key, m.kind, m.level, m.title, m.status, m.rating, m.read_count, m.comment_count, m.version,
                     m.updated_by, m.updated_at, p.slug
              from memories m left join projects p on p.id = m.project_id
              ${where.length ? "where " + where.join(" and ") : ""} order by ${order} limit ${limit}`,
        params,
    });
    const kinds: any[] = await db.select({
        sql: `select kind, count(*)::int n from memories m ${projectId ? "where (m.level = 'system' or m.project_id = ?) and m.status = 'active'" : "where m.status = 'active'"} group by 1 order by n desc`,
        params: projectId ? [projectId] : [],
    });
    const base = { project: opts.project, level: opts.level, kind: opts.kind, q: opts.q, obsolete: opts.obsolete || undefined, sort: opts.sort };
    const url = (p: Record<string, unknown>) => ctx.fns.rpc.url({ fn: "memory.viewer", params: Object.fromEntries(Object.entries({ ...base, ...p }).filter(([, v]) => v !== undefined && v !== "")) });
    const link = (label: string, p: Record<string, unknown>, on: boolean) => `<a class="w-link"${on ? ' style="font-weight:600"' : ""} href="${esc(url(p))}">${esc(label)}</a>`;
    const kindNav = [link("all kinds", { kind: undefined }, !opts.kind), ...kinds.map(k => link(`${k.kind} (${k.n})`, { kind: k.kind }, opts.kind === k.kind))].join(" · ");
    const levelNav = [link("all levels", { level: undefined }, !opts.level), link("project", { level: "project" }, opts.level === "project"), link("system", { level: "system" }, opts.level === "system")].join(" · ");
    const sortNav = (["updated", "reads", "rating", "key"] as const).map(s => link(s, { sort: s }, (opts.sort ?? "updated") === s)).join(" · ");
    const extra = link(opts.obsolete ? "hide obsolete" : "show obsolete", { obsolete: opts.obsolete ? undefined : true }, false);
    const search = `<form method="get" action="/rpc/memory.viewer" style="display:flex;gap:6px">` +
        `<input class="w-input" name="q" value="${esc(opts.q ?? "")}" placeholder="search memory…" style="flex:1">` +
        (opts.kind ? `<input type="hidden" name="kind" value="${esc(opts.kind)}">` : "") +
        (opts.project ? `<input type="hidden" name="project" value="${esc(opts.project)}">` : "") + `</form>`;
    const day = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");
    const head = w.heading({
        title: `Memory${opts.project ? " · " + opts.project : ""}${opts.q ? ` · “${opts.q}”` : ""}`,
        meta: `${rows.length} record${rows.length === 1 ? "" : "s"} · new memory (table memories)`,
    });
    const nav = w.box({ body: [kindNav, levelNav, "sort: " + sortNav + " · " + extra].map(x => `<div>${x}</div>`).join(""), mix: { text: "small", ink: "faint" } });
    // The search box stays on an empty page: a search that found nothing is changed right there.
    if (!rows.length) return w.box({ body: head + search + nav + w.empty({ title: "No records", icon: "tray" }), mix: { layout: "stack", gap: "s4" } });
    const table = w.table({
        columns: [{ key: "key" }, { key: "kind" }, { key: "title" }, { key: "level" }, { key: "rating", label: "★" }, { key: "reads" }, { key: "comments", label: "💬" }, { key: "changed" }],
        rows: rows.map(r => ({
            key: { html: `<a class="w-link" href="${esc(ctx.fns.rpc.url({ fn: "memory.entry", params: { id: Number(r.id) } }))}">${esc(r.key)}</a>` + (r.status === "obsolete" ? " " + w.badge({ text: "obsolete", tone: "warning" }) : "") },
            kind: r.kind,
            title: r.title ?? "",
            level: r.level === "project" ? (r.slug ?? "project") : "system",
            rating: Number(r.rating),
            reads: Number(r.read_count),
            comments: Number(r.comment_count) || "",
            changed: `${day(Number(r.updated_at))} · ${r.updated_by ?? ""} · v${r.version}`,
        })),
    });
    return w.box({ body: head + search + nav + table, mix: { layout: "stack", gap: "s4" } });
}
