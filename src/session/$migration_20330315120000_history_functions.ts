/**
 * historySql without column dependencies: history.my_messages / history.my_cleanups become views over
 * SECURITY DEFINER plpgsql functions. A view pinned public.messages columns (a migration that drops and re-adds a
 * column failed); a plpgsql body is not tracked as a dependency, so `messages` stays free to change.
 */
export default {
    up: async (ctx: Context) => {
        await ctx.fns.procs.db.exec({ sql: `
DROP VIEW IF EXISTS history.my_messages;
DROP VIEW IF EXISTS history.my_cleanups;
CREATE OR REPLACE FUNCTION history.messages_fn() RETURNS TABLE (
    idx integer, role text, type text, tool text, args jsonb, size integer, ts bigint, author text, folded text, content text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $f$
BEGIN
  RETURN QUERY EXECUTE $q$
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
  SELECT r.idx::int, r.role::text, COALESCE(r.message_type, 'message')::text,
         (CASE WHEN r.role = 'tool' THEN c.name
              WHEN r.tool_calls IS NOT NULL AND jsonb_typeof(r.tool_calls) = 'array'
                THEN (SELECT string_agg(x->>'name', ',') FROM jsonb_array_elements(r.tool_calls) x) END)::text,
         (CASE WHEN r.role = 'tool' THEN c.args ELSE r.tool_calls END)::jsonb,
         ((length(regexp_replace(COALESCE(r.content, ''), '"data":"[A-Za-z0-9+/=]+"', '', 'g')) + length(COALESCE(r.tool_calls::text, ''))) / 4
           + 1600 * ((length(COALESCE(r.content, '')) - length(replace(COALESCE(r.content, ''), '"type":"image"', ''))) / 14))::int,
         r.ts::bigint, r.author::text,
         (SELECT 'cl-' || f.cleanup_id FROM public.agent_folds f, line l WHERE l.agent_id = l.me AND f.agent_id = l.me AND f.undone_at IS NULL AND r.idx BETWEEN f.from_idx AND f.to_idx LIMIT 1)::text,
         r.content::text
  FROM rows r LEFT JOIN calls c ON r.role = 'tool' AND c.call_id = r.tool_call_id
  $q$;
END
$f$;
CREATE OR REPLACE FUNCTION history.cleanups_fn() RETURNS TABLE (
    id text, reason text, status text, before_tokens integer, after_tokens integer, created_at bigint, finished_at bigint, undone boolean, note text, folds jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $f$
BEGIN
  RETURN QUERY EXECUTE $q$
  SELECT ('cl-' || c.id)::text, c.reason::text, c.status::text, c.before_tokens::int, c.after_tokens::int, c.created_at::bigint, c.finished_at::bigint,
         (c.undone_at IS NOT NULL), c.note::text,
         COALESCE((SELECT jsonb_agg(jsonb_build_object('from', f.from_idx, 'to', f.to_idx, 'tokens', f.tokens, 'lesson', f.lesson,
           'constraints', f.constraints, 'undone', f.undone_at IS NOT NULL) ORDER BY f.from_idx)
           FROM public.agent_folds f WHERE f.cleanup_id = c.id), '[]'::jsonb)
  FROM public.agent_cleanups c
  WHERE c.agent_id = (SELECT me FROM history.line() LIMIT 1)
  $q$;
END
$f$;
REVOKE ALL ON FUNCTION history.messages_fn(), history.cleanups_fn() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION history.messages_fn(), history.cleanups_fn() TO history_reader;
CREATE VIEW history.my_messages AS SELECT * FROM history.messages_fn();
CREATE VIEW history.my_cleanups AS SELECT * FROM history.cleanups_fn();
REVOKE ALL ON history.my_messages, history.my_cleanups FROM PUBLIC;
GRANT SELECT ON history.my_messages, history.my_cleanups TO history_reader;
` });
    },
};
