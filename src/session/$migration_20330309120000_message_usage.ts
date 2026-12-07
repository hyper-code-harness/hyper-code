/** Provider token usage of the request that produced each assistant row (self-compaction: honest size per step). */
export default {
    up: async (ctx: Context) => {
        await ctx.fns.procs.db.exec({ sql: "ALTER TABLE messages ADD COLUMN IF NOT EXISTS usage JSONB" });
    },
};
