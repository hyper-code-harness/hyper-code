/**
 * Fix a memory record (memory v2) in place: replace a piece of its text, or change its summary, title, kind or key
 *
 * For small corrections without re-sending the whole record: `oldText` → `newText` replaces one exact occurrence in
 * `memory` (it must occur exactly once); `summary`, `title` and `kind` replace those fields; `newKey` renames.
 * Every fix raises `version` and records who changed it and when. System records: only the instance owner's agents.
 * To rewrite the whole text use memory.save on the same key.
 * @param opts.key Record key.
 * @param opts.level project (default) or system.
 * @param opts.oldText Exact text in memory to replace; must occur exactly once.
 * @param opts.newText Replacement for oldText.
 * @param opts.summary New summary.
 * @param opts.title New one-line title.
 * @param opts.kind New kind.
 * @param opts.newKey New key (rename).
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Record key. */
        key: string;
        /** project (default) or system. */
        level?: "project" | "user" | "system";
        /** Exact text in memory to replace; must occur exactly once. */
        oldText?: string;
        /** Replacement for oldText. */
        newText?: string;
        /** New summary. */
        summary?: string;
        /** New one-line title. */
        title?: string;
        /** New kind. */
        kind?: string;
        /** New key (rename). */
        newKey?: string;
        /** Version you read; when given and the record has moved on, the fix is refused. */
        ifVersion?: number;
    },
): Promise<{ key: string; level: string; version: number; changed: string[] }> {
    const s = await ctx.fns.memory.scope({});
    const level = opts.level ?? "project";
    if (level === "project" && !s.projectId) throw new Error("memory.fix: agent has no project");
    if (level === "user" && !s.userId) throw new Error("memory.fix: agent has no person");
    const uid = level === "user" ? s.userId : "";
    if (level === "system") {
        const u: any[] = s.userId ? await ctx.fns.procs.db.select({ sql: "select role from users where id = ?", params: [s.userId] }) : [];
        if (u[0]?.role !== "owner") throw new Error("memory.fix: only the instance owner's agents change system memory");
    }
    const pid = level === "project" ? s.projectId : "";
    const rows: any[] = await ctx.fns.procs.db.select({ sql: "select * from memories where level = ? and coalesce(project_id, '') = ? and coalesce(user_id, '') = ? and key = ?", params: [level, pid, uid, opts.key] });
    const r = rows[0];
    if (!r) throw new Error(`memory.fix: no ${level} record ${opts.key}`);
    if (opts.ifVersion !== undefined && Number(r.version) !== opts.ifVersion) throw new Error(`memory.fix: not fixed — ${opts.key} is at version ${r.version}, you read ${opts.ifVersion}; memory.get it again`);
    if (opts.ifVersion === undefined && r.updated_by && r.updated_by !== s.agentId) throw new Error(`memory.fix: not fixed — ${opts.key} was last changed by ${r.updated_by}; pass ifVersion: ${r.version} (the version you read) to fix another agent's record`);
    const set: string[] = [], params: any[] = [], changed: string[] = [];
    if (opts.oldText !== undefined) {
        if (opts.newText === undefined) throw new Error("memory.fix: oldText needs newText");
        const n = String(r.memory).split(opts.oldText).length - 1;
        if (n !== 1) throw new Error(`memory.fix: oldText occurs ${n} times in memory; it must occur exactly once`);
        set.push("memory = ?"); params.push(String(r.memory).replace(opts.oldText, () => opts.newText!)); changed.push("memory");
    }
    if (opts.summary !== undefined) {
        if (!opts.summary.trim()) throw new Error("memory.fix: summary cannot be empty");
        set.push("summary = ?"); params.push(opts.summary); changed.push("summary");
        // a title derived from the old summary's first line follows the new summary
        // (same rule as memory.save: first sentence of the first line, ≤100 chars)
        const firstLine = (t: string) => (t.trim().split("\n")[0] ?? "").slice(0, 200);
        const derived = (t: string) => { const l = t.trim().split("\n")[0] ?? ""; const s = l.match(/^.{20,}?[.!?](?=\s|$)/)?.[0] ?? l; return (s.length > 100 ? s.slice(0, 97).replace(/\s+\S*$/, "") + "…" : s).slice(0, 200); };
        const old = String(r.summary);
        if (opts.title === undefined && (r.title === derived(old) || r.title === firstLine(old))) { set.push("title = ?"); params.push(derived(opts.summary)); changed.push("title"); }
    }
    if (opts.title !== undefined) { set.push("title = ?"); params.push(opts.title.slice(0, 200)); changed.push("title"); }
    if (opts.kind !== undefined) { if (!opts.kind.trim()) throw new Error("memory.fix: kind cannot be empty"); set.push("kind = ?"); params.push(opts.kind.trim()); changed.push("kind"); }
    let key = opts.key;
    if (opts.newKey !== undefined && opts.newKey !== opts.key) {
        if (!/^[A-Za-z0-9][A-Za-z0-9._\/-]{0,199}$/.test(opts.newKey) || opts.newKey.includes("..")) throw new Error("memory.fix: newKey is a name by meaning: letters, digits, '-', '_', '.', '/'");
        const clash: any[] = await ctx.fns.procs.db.select({ sql: "select 1 from memories where level = ? and coalesce(project_id, '') = ? and coalesce(user_id, '') = ? and key = ?", params: [level, pid, uid, opts.newKey] });
        if (clash.length) throw new Error(`memory.fix: ${opts.newKey} already exists on this level`);
        set.push("key = ?"); params.push(opts.newKey); changed.push("key"); key = opts.newKey;
    }
    if (!set.length) throw new Error("memory.fix: nothing to change — give oldText/newText, summary, title, kind or newKey");
    const up: any[] = await ctx.fns.procs.db.select({
        sql: `update memories set ${set.join(", ")}, updated_by = ?, updated_at = ?, version = version + 1 where id = ? returning version`,
        params: [...params, s.agentId, Date.now(), r.id],
    });
    ctx.fns.procs.events.refresh({ topic: "memory", reason: "memory changed" });
    return { key, level, version: Number(up[0]?.version ?? 0), changed };
}
