// Journal of every Brave Search API request (brave.search), so spend is known on our side: one row per HTTP request.
const sql = `CREATE SCHEMA IF NOT EXISTS brave;
CREATE TABLE IF NOT EXISTS brave.calls(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  query text NOT NULL,
  count integer,
  "offset" integer,
  http_status integer,
  billed boolean NOT NULL DEFAULT false,
  error_code text,
  error text,
  results integer,
  ms integer,
  source text,
  agent_id text,
  rate_remaining text
);
CREATE INDEX IF NOT EXISTS brave_calls_at_idx ON brave.calls(at);
CREATE INDEX IF NOT EXISTS brave_calls_source_idx ON brave.calls(source, at);`;
export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql }); },
    down: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: "DROP SCHEMA IF EXISTS brave CASCADE" }); },
};
