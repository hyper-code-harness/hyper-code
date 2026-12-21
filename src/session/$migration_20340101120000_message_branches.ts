// Persists sibling branch groups created when editing a user message and forking a session at that index.
const upSql = `
CREATE TABLE IF NOT EXISTS message_branches (
    group_id    TEXT NOT NULL,
    agent_id    TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    message_idx INTEGER NOT NULL,
    ordinal     INTEGER NOT NULL,
    created_at  BIGINT NOT NULL,
    PRIMARY KEY (agent_id, message_idx)
);
CREATE INDEX IF NOT EXISTS idx_message_branches_group ON message_branches(group_id, ordinal, created_at);
`;

export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: upSql }); },
    down: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: "DROP INDEX IF EXISTS idx_message_branches_group; DROP TABLE IF EXISTS message_branches;" }); },
};
