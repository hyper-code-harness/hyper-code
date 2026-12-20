// agent_message_queue — durable per-agent FIFO follow-up queue.
// Messages submitted while an agent is busy (or already has queued items) wait here
// instead of coalescing into the active turn's transcript, and workerLoop dispatches
// them one-by-one after each clean turn finishes.
const upSql = `
CREATE TABLE IF NOT EXISTS agent_message_queue (
    id            TEXT PRIMARY KEY,
    agent_id      TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    text          TEXT NOT NULL DEFAULT '',
    context       TEXT,
    caption       TEXT,
    caption_title TEXT,
    request_id    TEXT,
    attachments   JSONB NOT NULL DEFAULT '[]'::jsonb,
    position      BIGINT NOT NULL,
    created_at    BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_message_queue_agent_pos
    ON agent_message_queue (agent_id, position, created_at, id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_message_queue_agent_req
    ON agent_message_queue (agent_id, request_id)
    WHERE request_id IS NOT NULL AND request_id <> '';
`;

export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: upSql }); },
};
