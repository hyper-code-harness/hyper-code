/** Self-compaction compactSelf: a fold may keep some rows verbatim (keep) and is marked by kind ("fold" | "stage"). Additive. */
export default {
    up: async (ctx: Context) => {
        await ctx.fns.procs.db.exec({ sql: `
ALTER TABLE agent_folds ADD COLUMN IF NOT EXISTS keep JSONB;
ALTER TABLE agent_folds ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'fold';
` });
    },
};
