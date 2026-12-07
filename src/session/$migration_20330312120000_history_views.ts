/**
 * Self-compaction historySql, safe version: the reader logs in as `history_reader` (so it can never SET ROLE back to
 * hyper) and may read only two security-barrier views in schema `history`. The views are owned by hyper and filter rows
 * through history.line(), which reads history.grants for the CALLING BACKEND PID — a value the reader cannot forge.
 * agent.historySql inserts the grant for the reader's pid before the query and deletes it after. Additive only.
 */
export default {
    up: async (ctx: Context) => {
        await ctx.fns.procs.db.exec({ sql: `
ALTER ROLE history_reader LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 4;
ALTER ROLE history_reader SET default_transaction_read_only = on;
ALTER ROLE history_reader SET statement_timeout = '20s';
ALTER ROLE history_reader SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE history_reader SET search_path = history, pg_catalog;
CREATE TABLE IF NOT EXISTS history.grants (
    pid INTEGER PRIMARY KEY,
    agent_id TEXT NOT NULL,
    line JSONB NOT NULL,
    expires_at BIGINT NOT NULL
);
REVOKE ALL ON history.grants FROM PUBLIC;
CREATE OR REPLACE FUNCTION history.line() RETURNS TABLE (agent_id text, up_to integer, me text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $f$
  SELECT l->>'id', NULLIF(l->>'upTo', '')::int, g.agent_id
  FROM history.grants g, jsonb_array_elements(g.line) l
  WHERE g.pid = pg_backend_pid() AND g.expires_at > (extract(epoch FROM clock_timestamp()) * 1000)::bigint
$f$;
REVOKE ALL ON FUNCTION history.line() FROM PUBLIC;
CREATE OR REPLACE VIEW history.my_messages WITH (security_barrier = true) AS
WITH line AS (SELECT * FROM history.line()),
own AS (SELECT m.* FROM public.messages m JOIN line l ON m.agent_id = l.agent_id AND l.agent_id = l.me),
inherited AS (
  SELECT m.* FROM public.messages m JOIN line l ON m.agent_id = l.agent_id AND l.agent_id <> l.me AND m.idx <= l.up_to
  WHERE NOT EXISTS (SELECT 1 FROM own o WHERE o.idx = m.idx)
),
rows AS (SELECT * FROM own UNION ALL SELECT * FROM inherited),
calls AS (
  SELECT c->>'id' AS call_id, c->>'name' AS name, c->'args' AS args
  FROM rows a, jsonb_array_elements(CASE WHEN jsonb_typeof(a.tool_calls) = 'array' THEN a.tool_calls ELSE '[]'::jsonb END) c
  WHERE a.role = 'assistant'
)
SELECT r.idx, r.role, COALESCE(r.message_type, 'message') AS type,
       CASE WHEN r.role = 'tool' THEN c.name
            WHEN r.tool_calls IS NOT NULL AND jsonb_typeof(r.tool_calls) = 'array'
              THEN (SELECT string_agg(x->>'name', ',') FROM jsonb_array_elements(r.tool_calls) x) END AS tool,
       CASE WHEN r.role = 'tool' THEN c.args ELSE r.tool_calls END AS args,
       ((length(regexp_replace(COALESCE(r.content, ''), '"data":"[A-Za-z0-9+/=]+"', '', 'g')) + length(COALESCE(r.tool_calls::text, ''))) / 4
         + 1600 * ((length(COALESCE(r.content, '')) - length(replace(COALESCE(r.content, ''), '"type":"image"', ''))) / 14))::int AS size,
       r.ts, r.author,
       (SELECT 'cl-' || f.cleanup_id FROM public.agent_folds f, line l WHERE l.agent_id = l.me AND f.agent_id = l.me AND f.undone_at IS NULL AND r.idx BETWEEN f.from_idx AND f.to_idx LIMIT 1) AS folded,
       r.content
FROM rows r LEFT JOIN calls c ON r.role = 'tool' AND c.call_id = r.tool_call_id;
CREATE OR REPLACE VIEW history.my_cleanups WITH (security_barrier = true) AS
SELECT 'cl-' || c.id AS id, c.reason, c.status, c.before_tokens, c.after_tokens, c.created_at, c.finished_at,
       c.undone_at IS NOT NULL AS undone, c.note,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('from', f.from_idx, 'to', f.to_idx, 'tokens', f.tokens, 'lesson', f.lesson,
         'constraints', f.constraints, 'undone', f.undone_at IS NOT NULL) ORDER BY f.from_idx)
         FROM public.agent_folds f WHERE f.cleanup_id = c.id), '[]'::jsonb) AS folds
FROM public.agent_cleanups c
WHERE c.agent_id = (SELECT me FROM history.line() LIMIT 1);
REVOKE ALL ON history.my_messages, history.my_cleanups FROM PUBLIC;
GRANT SELECT ON history.my_messages, history.my_cleanups TO history_reader;
` });
    },
};
