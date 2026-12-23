/**
 * Sessions of foreign agents (agy, …) that run a whole turn inside agent.run. One row per Hyper agent: which session
 * it continues, how much of our transcript that session was sent, and an answer not yet written to the chat. Additive.
 */
export default {
    up: async (ctx: Context) => {
        await ctx.fns.procs.db.exec({ sql: `
CREATE TABLE IF NOT EXISTS harness_sessions (
    agent_id   TEXT PRIMARY KEY,
    adapter    TEXT NOT NULL,
    session_id TEXT NOT NULL,
    sent_idx   BIGINT NOT NULL,
    view_hash  TEXT NOT NULL,
    open       BOOLEAN NOT NULL DEFAULT false,
    answer     JSONB,
    updated_at BIGINT NOT NULL
);
` });
    },
    down: async (ctx: Context) => {
        await ctx.fns.procs.db.exec({ sql: "DROP TABLE IF EXISTS harness_sessions" });
    },
};
