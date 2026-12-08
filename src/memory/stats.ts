/**
 * Statistics of memory records (memory v2): how much there is, what is read and what lies unused
 *
 * Counts the records the agent sees (its project and system) by level, kind and status; reads over the last 7 and
 * 30 days (summary and full apart); the most read and the best rated records; active records nobody has ever read; who writes and who reads most.
 * @param opts.level Only this level.
 * @param opts.top How many rows in each top list. @default 10 @minimum 1 @maximum 100
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Only this level. */
        level?: "project" | "user" | "system";
        /** How many rows in each top list. @default 10 @minimum 1 @maximum 100 */
        top?: number;
    },
): Promise<{
    total: number; active: number; obsolete: number;
    byLevel: Record<string, number>; byKind: Record<string, number>;
    reads: { days7: number; days30: number; full30: number };
    mostRead: Array<{ key: string; level: string; reads: number }>;
    topRated: Array<{ key: string; level: string; rating: number }>;
    readers: Array<{ agentId: string; reads: number }>;
    neverRead: Array<{ key: string; level: string; kind: string; ageDays: number }>;
    writers: Array<{ agentId: string; records: number }>;
}> {
    const s = await ctx.fns.memory.scope({});
    const where = ["(m.level = 'system' or (m.level = 'project' and m.project_id = ?) or (m.level = 'user' and m.user_id = ?))"];
    const params: any[] = [s.projectId, s.userId];
    if (opts.level) { where.push("m.level = ?"); params.push(opts.level); }
    const w = where.join(" and ");
    const top = Math.min(Math.max(Number(opts.top ?? 10), 1), 100);
    const now = Date.now(), day = 86_400_000;
    const db = ctx.fns.procs.db;
    const [groups = [], reads = [], most = [], never = [], writers = [], readers = [], rated = []] = await Promise.all([
        db.select({ sql: `select m.level, m.kind, m.status, count(*)::int n from memories m where ${w} group by 1, 2, 3`, params }),
        db.select({ sql: `select count(*) filter (where r.at > ?)::int d7, count(*)::int d30, count(*) filter (where r.full_text)::int f30
                          from memory_reads r join memories m on m.id = r.memory_id where ${w} and r.at > ?`, params: [now - 7 * day, ...params, now - 30 * day] }),
        db.select({ sql: `select m.key, m.level, count(*)::int n from memory_reads r join memories m on m.id = r.memory_id where ${w}
                          group by 1, 2 order by n desc, m.key limit ${top}`, params }),
        db.select({ sql: `select m.key, m.level, m.kind, m.created_at from memories m where ${w} and m.status = 'active'
                          and not exists (select 1 from memory_reads r where r.memory_id = m.id) order by m.created_at limit ${top}`, params }),
        db.select({ sql: `select m.created_by a, count(*)::int n from memories m where ${w} group by 1 order by n desc limit ${top}`, params }),
        db.select({ sql: `select r.agent_id a, count(*)::int n from memory_reads r join memories m on m.id = r.memory_id where ${w}
                          group by 1 order by n desc limit ${top}`, params }),
        db.select({ sql: `select m.key, m.level, m.rating from memories m where ${w} and m.rating <> 0 order by m.rating desc, m.key limit ${top}`, params }),
    ]) as any[][];
    const byLevel: Record<string, number> = {}, byKind: Record<string, number> = {};
    let total = 0, active = 0;
    for (const g of groups) {
        const n = Number(g.n);
        total += n;
        if (g.status === "active") { active += n; byKind[g.kind] = (byKind[g.kind] ?? 0) + n; }
        byLevel[g.level] = (byLevel[g.level] ?? 0) + n;
    }
    return {
        total, active, obsolete: total - active, byLevel, byKind,
        reads: { days7: Number(reads[0]?.d7 ?? 0), days30: Number(reads[0]?.d30 ?? 0), full30: Number(reads[0]?.f30 ?? 0) },
        mostRead: most.map(r => ({ key: r.key, level: r.level, reads: Number(r.n) })),
        neverRead: never.map(r => ({ key: r.key, level: r.level, kind: r.kind, ageDays: Math.floor((now - Number(r.created_at)) / day) })),
        writers: writers.map(r => ({ agentId: r.a ?? "?", records: Number(r.n) })),
        readers: readers.map(r => ({ agentId: r.a ?? "?", reads: Number(r.n) })),
        topRated: rated.map(r => ({ key: r.key, level: r.level, rating: Number(r.rating) })),
    };
}
