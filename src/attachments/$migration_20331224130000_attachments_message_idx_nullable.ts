/**
 * Lets an attachment exist without a message: a file added to a plan task has none until the task reaches the agent.
 * 20320201000000 declares the column nullable, but its CREATE TABLE IF NOT EXISTS left older tables with NOT NULL.
 * There is no down: rows without a message would not fit the old constraint.
 */
export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: "ALTER TABLE attachments ALTER COLUMN message_idx DROP NOT NULL;" }); },
};
