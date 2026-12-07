/**
 * Self-compaction historySql: a NOLOGIN role with no table rights and a `history` schema with snippet().
 *
 * agent.historySql switches to this role inside a read-only transaction, after creating temporary views filtered to the
 * calling agent's own line; the role can read only those views. Additive and idempotent.
 */
export default {
    up: async (ctx: Context) => {
        await ctx.fns.procs.db.exec({ sql: `
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'history_reader') THEN
    CREATE ROLE history_reader NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS history;
CREATE OR REPLACE FUNCTION history.snippet(body text, term text, width int DEFAULT 160) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $f$
  SELECT CASE
    WHEN body IS NULL THEN NULL
    WHEN term IS NULL OR term = '' OR strpos(lower(body), lower(term)) = 0
      THEN regexp_replace(left(body, width), '\\s+', ' ', 'g')
    ELSE regexp_replace(substr(body, greatest(1, strpos(lower(body), lower(term)) - width / 3), width), '\\s+', ' ', 'g')
  END
$f$;
GRANT USAGE ON SCHEMA history TO history_reader;
GRANT EXECUTE ON FUNCTION history.snippet(text, text, int) TO history_reader;
` });
    },
};
