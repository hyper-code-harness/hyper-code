/**
 * Rate a memory record (memory v2): +1 when it helped, -1 when it was wrong, useless or misleading
 *
 * Adds the vote to the record's `rating` and keeps who voted, when and why in memory_votes. Rate after you used a
 * record: a good how-to or rule climbs, a misleading one sinks (and should be fixed with memory.fix or marked with
 * memory.obsolete). One vote per agent per record: voting again replaces your earlier vote (and its note). The vote
 * remembers the version it was given for. You cannot rate a record you changed last — rate what others wrote and you used.
 * @param opts.key Record key.
 * @param opts.vote 1 — helped; -1 — wrong, useless or misleading.
 * @param opts.note Why, in a few words — what helped or what was wrong.
 * @param opts.level Only this level; the project record first, then system, when omitted.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Record key. */
        key: string;
        /** 1 — helped; -1 — wrong, useless or misleading. */
        vote: 1 | -1;
        /** Why, in a few words — what helped or what was wrong. */
        note?: string;
        /** Only this level; the project record first, then system, when omitted. */
        level?: "project" | "user" | "system";
    },
): Promise<{ key: string; level: string; rating: number }> {
    if (opts.vote !== 1 && opts.vote !== -1) throw new Error("memory.rate: vote is 1 (helped) or -1 (wrong, useless, misleading)");
    const s = await ctx.fns.memory.scope({});
    const where = ["key = ?", "(level = 'system' or (level = 'project' and project_id = ?) or (level = 'user' and user_id = ?))"];
    const params: any[] = [opts.key, s.projectId, s.userId];
    if (opts.level) { where.push("level = ?"); params.push(opts.level); }
    const rows: any[] = await ctx.fns.procs.db.select({ sql: `select id, level, version, updated_by from memories where ${where.join(" and ")} order by case level when 'project' then 0 when 'user' then 1 else 2 end limit 1`, params });
    const r = rows[0];
    if (!r) throw new Error(`memory.rate: no record ${opts.key}`);
    if (r.updated_by && r.updated_by === s.agentId) throw new Error(`memory.rate: you changed ${opts.key} last — a vote is for a record someone else wrote and you used; not counted`);
    await ctx.fns.procs.db.run({ sql: "delete from memory_votes where memory_id = ? and agent_id is not distinct from ?", params: [r.id, s.agentId] });
    await ctx.fns.procs.db.run({ sql: "insert into memory_votes (memory_id, agent_id, vote, note, at, version) values (?, ?, ?, ?, ?, ?)", params: [r.id, s.agentId, opts.vote, opts.note ?? null, Date.now(), Number(r.version)] });
    const up: any[] = await ctx.fns.procs.db.select({ sql: "update memories set rating = (select coalesce(sum(vote), 0) from memory_votes where memory_id = ?) where id = ? returning rating", params: [r.id, r.id] });
    ctx.fns.procs.events.refresh({ topic: "memory", reason: "memory rated" });
    return { key: opts.key, level: r.level, rating: Number(up[0]?.rating ?? 0) };
}
