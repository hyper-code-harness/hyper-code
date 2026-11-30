// Deploys Brave accounting enabled by default. Preserve existing coverage and owner pauses.
export default {
    async up(ctx: Context) {
        await ctx.fns.procs.db.transaction({ fn: async () => {
            await ctx.fns.procs.db.exec({ sql: `
                SELECT pg_advisory_xact_lock(1583205711);
                CREATE TABLE IF NOT EXISTS brave_usage_control (
                    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
                    enabled BOOLEAN NOT NULL,
                    first_enabled_at BIGINT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS brave_usage_requests (
                    id UUID PRIMARY KEY,
                    started_at BIGINT NOT NULL,
                    finished_at BIGINT NOT NULL,
                    responded_at BIGINT,
                    agent_id TEXT,
                    client_id TEXT,
                    http_status SMALLINT CHECK (http_status BETWEEN 100 AND 599),
                    error_kind TEXT CHECK (error_kind IN ('http', 'transport', 'timeout', 'response')),
                    quota JSONB
                );
                CREATE INDEX IF NOT EXISTS brave_usage_time ON brave_usage_requests (started_at);
                CREATE INDEX IF NOT EXISTS brave_usage_response_time ON brave_usage_requests (responded_at DESC) WHERE responded_at IS NOT NULL;
            ` });
            await ctx.fns.procs.db.run({
                sql: `INSERT INTO brave_usage_control (singleton, enabled, first_enabled_at) VALUES (TRUE, TRUE, ?)
                      ON CONFLICT (singleton) DO NOTHING`,
                params: [Date.now()],
            });
        } });
    },
};
