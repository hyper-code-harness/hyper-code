// One Brave journal. brave_usage_requests gains what the second journal (brave.calls, written by plugins/brave on the
// crm server) had and it did not: the search text, the other request parameters, who asked, the result count and
// Brave's own error code. Timing needs no column — started_at, responded_at and finished_at are already there.
// Rows of brave.calls are moved in first; only then is that table dropped. Where both journals recorded the same
// request, the existing row is completed instead of adding a second one.
// brave_usage_control stays for now (drops are a later release); nothing reads it any more — collection is always on.
export default {
    async up(ctx: Context) {
        await ctx.fns.procs.db.transaction({ fn: async () => {
            await ctx.fns.procs.db.exec({ sql: `
                SELECT pg_advisory_xact_lock(1583205711);
                ALTER TABLE brave_usage_requests ADD COLUMN IF NOT EXISTS query TEXT;
                ALTER TABLE brave_usage_requests ADD COLUMN IF NOT EXISTS params JSONB;
                ALTER TABLE brave_usage_requests ADD COLUMN IF NOT EXISTS source TEXT;
                ALTER TABLE brave_usage_requests ADD COLUMN IF NOT EXISTS results INTEGER;
                ALTER TABLE brave_usage_requests ADD COLUMN IF NOT EXISTS error_code TEXT;
                CREATE INDEX IF NOT EXISTS brave_usage_errors ON brave_usage_requests (started_at DESC) WHERE error_kind IS NOT NULL;

                DO $move$
                DECLARE
                    c RECORD;
                    hit UUID;
                    at_ms BIGINT;
                    agent TEXT;
                    code TEXT;
                    origin TEXT;
                    sent JSONB;
                BEGIN
                    IF to_regclass('brave.calls') IS NULL THEN RETURN; END IF;
                    LOCK TABLE brave.calls IN ACCESS EXCLUSIVE MODE;
                    FOR c IN SELECT * FROM brave.calls ORDER BY at, id LOOP
                        at_ms := (extract(epoch FROM c.at) * 1000)::bigint;
                        agent := CASE WHEN c.agent_id ~ '^[a-z]{1,16}$' THEN c.agent_id END;
                        -- NETWORK, INVALID_JSON and HTTP_<n> were made up by the old journal; error_kind says the same.
                        code := CASE WHEN c.error_code ~ '^[A-Z_]{1,64}$' AND c.error_code NOT IN ('NETWORK', 'INVALID_JSON')
                            AND c.error_code !~ '^HTTP_' THEN c.error_code END;
                        origin := CASE WHEN c.source ~ '^[A-Za-z0-9_.:-]{1,64}$' THEN c.source END;
                        sent := jsonb_strip_nulls(jsonb_build_object('count', c.count::text, 'offset', c."offset"::text));
                        -- The same request in the other journal: written a moment earlier, same status and agent.
                        SELECT r.id INTO hit FROM brave_usage_requests r
                        WHERE r.query IS NULL AND r.finished_at BETWEEN at_ms - 5000 AND at_ms + 1000
                            AND r.http_status IS NOT DISTINCT FROM c.http_status AND r.agent_id IS NOT DISTINCT FROM agent
                        ORDER BY abs(r.finished_at - at_ms), r.id LIMIT 1;
                        IF hit IS NOT NULL THEN
                            UPDATE brave_usage_requests SET query = left(c.query, 2000), params = sent, source = origin,
                                results = c.results, error_code = code WHERE id = hit;
                        ELSE
                            INSERT INTO brave_usage_requests (id, started_at, finished_at, responded_at, agent_id, http_status,
                                error_kind, quota, query, params, source, results, error_code)
                            VALUES (gen_random_uuid(), at_ms - greatest(coalesce(c.ms, 0), 0), at_ms, NULL, agent,
                                CASE WHEN c.http_status BETWEEN 100 AND 599 THEN c.http_status END,
                                CASE WHEN c.http_status IS NULL AND c.error LIKE '%timed out%' THEN 'timeout'
                                     WHEN c.http_status IS NULL THEN 'transport'
                                     WHEN c.http_status NOT BETWEEN 200 AND 299 THEN 'http'
                                     WHEN c.error_code IS NOT NULL THEN 'response' END,
                                (SELECT jsonb_agg(jsonb_build_object('windowSeconds', NULL, 'limit', NULL,
                                        'remaining', part::bigint, 'resetSeconds', NULL) ORDER BY n)
                                 FROM regexp_split_to_table(c.rate_remaining, '\\s*,\\s*') WITH ORDINALITY AS t(part, n)
                                 WHERE part ~ '^[0-9]{1,12}$'),
                                left(c.query, 2000), sent, origin, c.results, code);
                        END IF;
                    END LOOP;
                    DROP TABLE brave.calls;
                    IF NOT EXISTS (SELECT 1 FROM pg_class k JOIN pg_namespace n ON n.oid = k.relnamespace WHERE n.nspname = 'brave') THEN
                        DROP SCHEMA brave;
                    END IF;
                END
                $move$;
            ` });
        } });
    },
};
