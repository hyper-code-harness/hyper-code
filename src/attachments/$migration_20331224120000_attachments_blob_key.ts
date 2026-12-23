/**
 * Adds the place of an attached file inside the blob folder, beside the absolute path kept so far.
 * Rows without it (everything stored before 2026-12-24) keep working through storage_path.
 */
export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: "ALTER TABLE attachments ADD COLUMN IF NOT EXISTS blob_key TEXT;" }); },
    down: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: "ALTER TABLE attachments DROP COLUMN IF EXISTS blob_key;" }); },
};
