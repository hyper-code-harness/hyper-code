/**
 * Mark a memory record (memory v2) obsolete: it stays readable but leaves the catalog and search
 *
 * Use when a record is no longer true or was replaced by another one; say why (and which key replaces it) in
 * `reason`. Nothing is deleted: memory.get still returns it with the reason, memory.save on the same key makes it
 * active again. System records follow the same rule as memory.save: only the instance owner's agents.
 * @param opts.key Record key.
 * @param opts.level project (default) or system.
 * @param opts.reason Why it is obsolete, e.g. "replaced by migration-order".
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Record key. */
        key: string;
        /** project (default) or system. */
        level?: "project" | "user" | "system";
        /** Why it is obsolete, e.g. "replaced by migration-order". */
        reason?: string;
    },
): Promise<{ key: string; level: string; status: "obsolete" }> {
    const s = await ctx.fns.memory.scope({});
    const level = opts.level ?? "project";
    if (level === "project" && !s.projectId) throw new Error("memory.obsolete: agent has no project");
    if (level === "user" && !s.userId) throw new Error("memory.obsolete: agent has no person");
    if (level === "system") {
        const rows: any[] = s.userId ? await ctx.fns.procs.db.select({ sql: "select role from users where id = ?", params: [s.userId] }) : [];
        if (rows[0]?.role !== "owner") throw new Error("memory.obsolete: only the instance owner's agents change system memory");
    }
    const r = await ctx.fns.procs.db.run({
        sql: `update memories set status = 'obsolete', obsolete_reason = ?, updated_by = ?, updated_at = ?
              where level = ? and coalesce(project_id, '') = ? and coalesce(user_id, '') = ? and key = ?`,
        params: [opts.reason ?? null, s.agentId, Date.now(), level, level === "project" ? s.projectId : "", level === "user" ? s.userId : "", opts.key],
    });
    if (!r.changes) throw new Error(`memory.obsolete: no ${level} record ${opts.key}`);
    ctx.fns.procs.events.refresh({ topic: "memory", reason: "memory changed" });
    return { key: opts.key, level, status: "obsolete" };
}
