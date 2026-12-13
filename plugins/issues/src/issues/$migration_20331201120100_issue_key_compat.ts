const upSql = `
ALTER TABLE issues.project ADD COLUMN IF NOT EXISTS legacy_hyp_through int;

CREATE OR REPLACE FUNCTION issues.issue_key(project_key text, legacy_hyp_through int, issue_number int)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT (CASE WHEN issue_number <= legacy_hyp_through THEN 'HYP' ELSE project_key END) || '-' || issue_number
$$;
`;

export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: upSql }); },
};
