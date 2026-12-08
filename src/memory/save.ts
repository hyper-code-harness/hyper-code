/**
 * Save a memory record (memory v2): create it or update it by key, the body in the database
 *
 * The one write function of the new memory. A record is `kind` + `key` + `summary` + `memory` on one of two levels:
 * `project` (default — the calling agent's project) or `system` (everyone; only the instance owner's agents).
 * Saving an existing key on the same level replaces its text and raises `version`; an obsolete record becomes
 * active again. A record last written by another agent is not overwritten blindly: read it, merge, and save with
 * `ifVersion` (its version), or use memory.fix. The answer says whether it was created, the previous version and
 * author, and `similar` records — merge them when they are about the same thing. `title` defaults to the first line
 * of summary. `kind` is a free string; the usual ones are how-to, rule, fact, decision, pitfall, preference, code
 * (memory.kinds lists what is in use). `summary` is the short version a reader looks into before deciding to read
 * the whole `memory`, so put the point and its why there. Before every save look at what is already there —
 * memory.catalog and memory.search with the topic's words, right before saving — then extend the record you found (same key, or memory.fix) instead of adding a second one.
 * @param opts.key Name by meaning, e.g. tools-only-with-reason; letters, digits, '-', '_', '.', '/'.
 * @param opts.kind Free string: how-to, rule, fact, decision, pitfall, preference, code — or your own.
 * @param opts.summary Short version of the record (a few lines): what it says and when it applies.
 * @param opts.memory Full text in Markdown.
 * @param opts.title One line for the catalog; the first line of summary when omitted.
 * @param opts.level project (default) or system.
 * @param opts.newTopic Creating a key while records on a similar topic exist is refused with their list (key, kind,
 *   version, summary); after reading them, pass newTopic: true when yours is really a different thought.
 * @param opts.ifVersion Guard against overwriting someone else's text: 0 — create only, fail if the key exists;
 *   N — update only if the record is still at version N (take it from memory.get). Required to overwrite a record
 *   last changed by another agent.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Name by meaning, e.g. tools-only-with-reason; letters, digits, '-', '_', '.', '/'. */
        key: string;
        /** Free string: how-to, rule, fact, decision, pitfall, preference, code — or your own. */
        kind: string;
        /** Short version of the record (a few lines): what it says and when it applies. */
        summary: string;
        /** Full text in Markdown. */
        memory: string;
        /** One line for the catalog; the first line of summary when omitted. */
        title?: string;
        /** project (default) or system. */
        level?: "project" | "user" | "system";
        /** 0 — create only; N — update only if the record is still at version N. Required to overwrite another agent's record. */
        ifVersion?: number;
        /** Confirm that a new key is a different thought from the similar records save listed. @default false */
        newTopic?: boolean;
    },
): Promise<{
    id: number; key: string; level: "project" | "user" | "system"; projectId: string | null; kind: string; version: number; created: boolean;
    previous: { version: number; updatedBy: string | null; updatedAt: number } | null;
    similar: Array<{ key: string; kind: string; title: string | null }>;
}> {
    const key = String(opts.key ?? "").trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._\/-]{0,199}$/.test(key) || key.includes("..")) throw new Error("memory.save: key is a name by meaning: letters, digits, '-', '_', '.', '/' (e.g. tools-only-with-reason)");
    const kind = String(opts.kind ?? "").trim();
    if (!kind) throw new Error("memory.save: kind is required (how-to, rule, fact, decision, pitfall, preference or your own)");
    if (!String(opts.summary ?? "").trim()) throw new Error("memory.save: summary is required — the short version a reader looks into first");
    if (!String(opts.memory ?? "").trim()) throw new Error("memory.save: memory (the full text) is required");
    const s = await ctx.fns.memory.scope({});
    const level = opts.level ?? "project";
    let projectId: string | null = null;
    let userId: string | null = null;
    if (level === "user") {
        if (!s.userId) throw new Error("memory.save: agent has no person — level \"user\" needs the person who started the chat");
        userId = s.userId;
    } else if (level === "project") {
        if (!s.projectId) throw new Error("memory.save: agent has no project — project.list({}) finds one, project.assign joins it; or level \"system\" on the owner's request");
        projectId = s.projectId;
    } else if (level === "system") {
        const rows: any[] = s.userId ? await ctx.fns.procs.db.select({ sql: "select role from users where id = ?", params: [s.userId] }) : [];
        if (rows[0]?.role !== "owner") throw new Error("memory.save: system memory is shared with everyone; only the instance owner's agents write it — propose the change to your person");
    } else throw new Error(`memory.save: unknown level ${level}`);
    const firstLine = String(opts.summary).trim().split("\n")[0] ?? "";
    const sentence = firstLine.match(/^.{20,}?[.!?](?=\s|$)/)?.[0] ?? firstLine;
    const title = (opts.title ?? (sentence.length > 100 ? sentence.slice(0, 97).replace(/\s+\S*$/, "") + "…" : sentence)).slice(0, 200);
    const db = ctx.fns.procs.db;
    const cur: any = ((await db.select({ sql: "select version, updated_by, updated_at, summary from memories where level = ? and coalesce(project_id, '') = ? and coalesce(user_id, '') = ? and key = ?", params: [level, projectId ?? "", userId ?? "", key] })) as any[])[0];
    const curText = (c: any) => `version ${c.version}, last changed by ${c.updated_by ?? "?"} at ${new Date(Number(c.updated_at)).toISOString()}; its summary: ${String(c.summary).slice(0, 300)}`;
    if (opts.ifVersion === 0 && cur) throw new Error(`memory.save: ${key} already exists (${curText(cur)}). Extend it: memory.get({ key, detail: "full" }), then save with ifVersion: ${cur.version}, or memory.fix`);
    if (opts.ifVersion != null && opts.ifVersion > 0 && (!cur || Number(cur.version) !== opts.ifVersion)) throw new Error(cur
        ? `memory.save: ${key} changed since you read it (${curText(cur)}); read it again and merge, then save with ifVersion: ${cur.version}`
        : `memory.save: ${key} does not exist; save without ifVersion (or ifVersion: 0) to create it`);
    if (opts.ifVersion == null && cur && cur.updated_by && cur.updated_by !== s.agentId) throw new Error(`memory.save: ${key} was written by another agent (${curText(cur)}). Do not overwrite it blindly: memory.get({ key, detail: "full" }), merge your part into its text, then save with ifVersion: ${cur.version} — or memory.fix for a small change`);
    // Other records that look like the same topic. Creating a new key next to them needs an explicit newTopic.
    const words = `${key.replace(/[-_./]/g, " ")} ${title} ${String(opts.summary).slice(0, 300)}`.replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(w => w.length > 3).slice(0, 20).join(" ");
    const similar: any[] = words ? await db.select({
        sql: `select key, kind, title, version, summary, updated_by, updated_at from memories where (key @@@ paradedb.match('key', ?) or title @@@ paradedb.match('title', ?) or summary @@@ paradedb.match('summary', ?))
              and status = 'active' and key <> ? and (level = 'system' or project_id = ? or user_id = ?) order by paradedb.score(id) desc limit 3`,
        params: [words, words, words, key, projectId ?? "", userId ?? ""],
    }).catch(() => []) : [];
    // Refuse only on a strong match: at least two shared words (by their first 5 letters) in key, title and summary.
    const stems = (t: string) => new Set(String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter(w => w.length > 3).map(w => w.slice(0, 5)));
    const mine = stems(`${key.replace(/[-_./]/g, " ")} ${title} ${opts.summary}`);
    // Words found in most of the project's records (its name, "service", …) say nothing about the topic: drop them.
    const pool: any[] = similar.length ? await db.select({ sql: "select key, title, summary from memories where status = 'active' and level = ? and coalesce(project_id, '') = ? and coalesce(user_id, '') = ? limit 500", params: [level, projectId ?? "", userId ?? ""] }) : [];
    const df = new Map<string, number>();
    for (const r of pool) for (const w of stems(`${String(r.key).replace(/[-_./]/g, " ")} ${r.title ?? ""} ${r.summary}`)) df.set(w, (df.get(w) ?? 0) + 1);
    const common = (w: string) => pool.length >= 3 && (df.get(w) ?? 0) / pool.length >= 0.4;
    // The agent's own records from the last 30 minutes are its current batch: it knows them, a refusal there is noise.
    const fresh = (r: any) => r.updated_by === s.agentId && Date.now() - Number(r.updated_at) < 30 * 60_000;
    const strong = similar.filter(r => !fresh(r)).filter(r => [...stems(`${String(r.key).replace(/[-_./]/g, " ")} ${r.title ?? ""} ${r.summary}`)].filter(w => mine.has(w) && !common(w)).length >= 2);
    if (!cur && strong.length && !opts.newTopic) throw new Error(`memory.save: not saved — ${key} would be a new record, and these look like the same topic:\n` +
        strong.map(r => `- ${r.key} [${r.kind}] v${r.version}: ${String(r.summary).replace(/\s+/g, " ").slice(0, 200)}`).join("\n") +
        `\nSame thought → extend that record (memory.get its full text, merge, save with its key and ifVersion: <version>, or memory.fix). A different thought → save again with newTopic: true.`);
    const now = Date.now();
    const rows: any[] = await db.select({
        sql: `insert into memories (level, project_id, user_id, kind, key, title, summary, memory, status, created_by, updated_by, created_at, updated_at)
              values (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)
              on conflict (level, coalesce(project_id, ''), coalesce(user_id, ''), key) do update set
                kind = excluded.kind, title = excluded.title, summary = excluded.summary, memory = excluded.memory,
                status = 'active', obsolete_reason = null, updated_by = excluded.updated_by, updated_at = excluded.updated_at,
                version = memories.version + 1
              ${opts.ifVersion != null && opts.ifVersion > 0 ? "where memories.version = " + Number(opts.ifVersion) : ""}
              returning id, version`,
        params: [level, projectId, userId, kind, key, title, opts.summary, opts.memory, s.agentId, s.agentId, now, now],
    });
    if (!rows.length) throw new Error(`memory.save: ${key} changed while saving; read it again and merge`);
    ctx.fns.procs.events.refresh({ topic: "memory", reason: "memory changed" });
    const row = rows[0]!;
    const version = Number(row.version);
    return {
        id: Number(row.id), key, level, projectId, kind, version, created: !cur,
        previous: cur ? { version: Number(cur.version), updatedBy: cur.updated_by ?? null, updatedAt: Number(cur.updated_at) } : null,
        similar: similar.map(r => ({ key: r.key, kind: r.kind, title: r.title ?? null })),
    };
}
