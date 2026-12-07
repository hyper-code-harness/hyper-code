/** Self-compaction: cleanups (one tidy-up, id shown as cl-<id>) and the folds made in them. Additive only. */
export default {
    up: async (ctx: Context) => {
        await ctx.fns.procs.db.exec({ sql: `
CREATE TABLE IF NOT EXISTS agent_cleanups (
    id BIGSERIAL PRIMARY KEY,
    agent_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    before_tokens INTEGER,
    after_tokens INTEGER,
    note TEXT,
    created_at BIGINT NOT NULL,
    finished_at BIGINT,
    undone_at BIGINT
);
CREATE INDEX IF NOT EXISTS agent_cleanups_agent_idx ON agent_cleanups (agent_id, id DESC);
CREATE TABLE IF NOT EXISTS agent_folds (
    id BIGSERIAL PRIMARY KEY,
    agent_id TEXT NOT NULL,
    cleanup_id BIGINT NOT NULL,
    from_idx INTEGER NOT NULL,
    to_idx INTEGER NOT NULL,
    lesson TEXT NOT NULL,
    constraints TEXT,
    unverified TEXT,
    tokens INTEGER NOT NULL DEFAULT 0,
    humans JSONB,
    created_at BIGINT NOT NULL,
    undone_at BIGINT
);
CREATE INDEX IF NOT EXISTS agent_folds_agent_idx ON agent_folds (agent_id, from_idx);
` });
    },
};
