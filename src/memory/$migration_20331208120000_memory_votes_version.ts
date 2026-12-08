// Memory v2: a vote remembers which version of the record it was given for.
export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: "ALTER TABLE memory_votes ADD COLUMN IF NOT EXISTS version INTEGER;" }); },
    down: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: "ALTER TABLE memory_votes DROP COLUMN IF EXISTS version;" }); },
};
