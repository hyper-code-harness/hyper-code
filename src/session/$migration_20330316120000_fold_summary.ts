/**
 * Self-compaction: agent_folds.lesson becomes summary — the text the model writes is what replaces the piece, not a
 * lesson for later. history.cleanups_fn() reads the column inside EXECUTE, so it is recreated with the new name.
 * Safe while code still says lesson: agent.applyFolds treats a failed read as "no folds". Idempotent.
 */
export default {
    up: async (ctx: Context) => {
        await ctx.fns.procs.db.exec({ sql: `
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'agent_folds' AND column_name = 'lesson') THEN
    ALTER TABLE agent_folds RENAME COLUMN lesson TO summary;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION history.cleanups_fn() RETURNS TABLE (
    id text, reason text, status text, before_tokens integer, after_tokens integer, created_at bigint, finished_at bigint, undone boolean, note text, folds jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $f$
BEGIN
  RETURN QUERY EXECUTE $q$
  SELECT ('cl-' || c.id)::text, c.reason::text, c.status::text, c.before_tokens::int, c.after_tokens::int, c.created_at::bigint, c.finished_at::bigint,
         (c.undone_at IS NOT NULL), c.note::text,
         COALESCE((SELECT jsonb_agg(jsonb_build_object('from', f.from_idx, 'to', f.to_idx, 'tokens', f.tokens, 'summary', f.summary,
           'constraints', f.constraints, 'undone', f.undone_at IS NOT NULL) ORDER BY f.from_idx)
           FROM public.agent_folds f WHERE f.cleanup_id = c.id), '[]'::jsonb)
  FROM public.agent_cleanups c
  WHERE c.agent_id = (SELECT me FROM history.line() LIMIT 1)
  $q$;
END
$f$;
` });
    },
};
