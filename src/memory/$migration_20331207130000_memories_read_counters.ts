// Memory v2: read counters on the record itself, so catalog and get show them without a join. The detailed log
// (who, when, summary or full) stays in memory_reads.
const upSql = `
ALTER TABLE memories ADD COLUMN IF NOT EXISTS read_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE memories ADD COLUMN IF NOT EXISTS full_read_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE memories ADD COLUMN IF NOT EXISTS last_read_at BIGINT;
ALTER TABLE memories ADD COLUMN IF NOT EXISTS last_read_by TEXT;
UPDATE memories m SET read_count = r.n, full_read_count = r.f, last_read_at = r.at
  FROM (SELECT memory_id, count(*)::int n, count(*) FILTER (WHERE full_text)::int f, max(at) at FROM memory_reads GROUP BY 1) r
 WHERE r.memory_id = m.id;
`;

export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: upSql }); },
    down: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: "ALTER TABLE memories DROP COLUMN IF EXISTS read_count, DROP COLUMN IF EXISTS full_read_count, DROP COLUMN IF EXISTS last_read_at, DROP COLUMN IF EXISTS last_read_by;" }); },
};
