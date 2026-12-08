// Memory v2: comments on a record — remarks, doubts, "this broke on X", without changing the record itself.
const upSql = `
CREATE TABLE IF NOT EXISTS memory_comments (
    id BIGSERIAL PRIMARY KEY,
    memory_id BIGINT NOT NULL,
    author TEXT,
    body TEXT NOT NULL,
    at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS memory_comments_memory_idx ON memory_comments (memory_id, at);
ALTER TABLE memories ADD COLUMN IF NOT EXISTS comment_count INTEGER NOT NULL DEFAULT 0;
`;

export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: upSql }); },
    down: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: "DROP TABLE IF EXISTS memory_comments; ALTER TABLE memories DROP COLUMN IF EXISTS comment_count;" }); },
};
