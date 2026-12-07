/**
 * historySql no longer uses a separate role and views (it runs a read-only SELECT on the main pool), so the `history`
 * schema and the `history_reader` role go away. Idempotent; a role that still owns something elsewhere is left alone.
 */
export default {
    up: async (ctx: Context) => {
        await ctx.fns.procs.db.exec({ sql: `
DROP SCHEMA IF EXISTS history CASCADE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'history_reader') THEN
    BEGIN
      EXECUTE 'DROP OWNED BY history_reader';
      EXECUTE 'DROP ROLE history_reader';
    EXCEPTION WHEN others THEN
      RAISE NOTICE 'history_reader kept: %', SQLERRM;
    END;
  END IF;
END $$;
` });
    },
};
