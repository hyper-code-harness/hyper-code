/**
 * Resolves a project reference to its Issues settings, creating them on first use
 *
 * Accepts nothing (the built-in `default` project, key GEN, with HYP kept as an alias), an Issues key, a Hyper project id or its slug.
 * A Hyper project used for the first time gets a key derived from its slug and the default statuses.
 * @param opts.project Issues key, Hyper project id or slug; omitted means the default project.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Issues key, Hyper project id or slug; omitted means the default project. */
    project?: string;
} = {}): Promise<types.issues.ProjectSettings> {
    const db = ctx.fns.procs.db;
    const ref = String(opts.project ?? "").trim() || "default";
    const upper = ref.toUpperCase();
    const load = async (where: string, param: string) => (await db.select({
        sql: `SELECT p.project_id AS "projectId", p.key, p.statuses, CASE WHEN p.project_id = 'default' AND p.key = 'GEN' THEN 'Общие задачи' ELSE COALESCE(h.title, 'Default') END AS title,
                     CASE WHEN p.project_id = 'default' AND p.key = 'GEN' THEN 'Общие задачи без отдельного проекта. Используется, если при создании не выбран проект. Задачи по ядру Hyper заводите в Hyper Core (HYPE)' END AS description
                FROM issues.project p LEFT JOIN projects h ON h.id = p.project_id
               WHERE ${where}`, params: [param],
    }) as types.issues.ProjectSettings[])[0];
    const found = await load("p.key = ?", upper) ?? await load("p.project_id = ?", upper === "HYP" || upper === "GEN" ? "default" : ref);
    if (found) return found;

    let projectId = "default", base = "GEN";
    if (ref !== "default" && upper !== "HYP" && upper !== "GEN") {
        const hyper = (await db.select({ sql: "SELECT id, slug, title FROM projects WHERE id = ? OR slug = ?", params: [ref, ref] }) as any[])[0];
        if (!hyper) throw new Error(`issues: unknown project ${ref}`);
        const again = await load("p.project_id = ?", hyper.id);
        if (again) return again;
        projectId = hyper.id;
        base = (String(hyper.slug || hyper.title).replace(/[^A-Za-z0-9]/g, "").toUpperCase().replace(/^[0-9]+/, "") || "P").slice(0, 4).padEnd(2, "X");
    }
    for (let i = 0; i < 100; i++) {
        const key = i === 0 ? base : `${base.slice(0, 8)}${i + 1}`;
        if (projectId !== "default" && (key === "GEN" || key === "HYP")) continue;
        if (projectId === "default" && i > 0) break; // GEN is reserved; a collision needs an explicit resolution.
        const rows = await db.select({
            sql: `INSERT INTO issues.project (project_id, key, statuses) VALUES (?, ?, ?::jsonb)
                  ON CONFLICT DO NOTHING RETURNING project_id`,
            params: [projectId, key, JSON.stringify(ctx.fns.issues.defaultStatuses({}))],
        });
        if (rows.length) break;
        const mine = await load("p.project_id = ?", projectId);
        if (mine) return mine;
    }
    await db.run({ sql: "INSERT INTO issues.counter (project_id) VALUES (?) ON CONFLICT DO NOTHING", params: [projectId] });
    const created = await load("p.project_id = ?", projectId);
    if (!created) throw new Error(`issues: could not create settings for project ${ref}`);
    return created;
}
