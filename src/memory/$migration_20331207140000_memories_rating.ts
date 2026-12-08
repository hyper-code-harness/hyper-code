// Memory v2: rating of a record. Agents and people vote +1 (helped) / -1 (wrong, useless, misleading) with a note;
// the record keeps the sum, memory_votes keeps who voted, when and why.
const upSql = `
ALTER TABLE memories ADD COLUMN IF NOT EXISTS rating INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS memory_votes (
    id BIGSERIAL PRIMARY KEY,
    memory_id BIGINT NOT NULL,
    agent_id TEXT,
    vote INTEGER NOT NULL CHECK (vote IN (-1, 1)),
    note TEXT,
    at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS memory_votes_memory_idx ON memory_votes (memory_id, at);
`;

export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: upSql }); },
    down: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: "DROP TABLE IF EXISTS memory_votes; ALTER TABLE memories DROP COLUMN IF EXISTS rating;" }); },
};
