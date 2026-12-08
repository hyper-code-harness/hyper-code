// Memory v2 (HYP-10): the body lives in the database, not in files. Two levels — system (everyone) and project
// (one project, project_id as plain text, no foreign keys). kind is free text (how-to, rule, fact, …). summary is a
// short version of the record to look into before reading the whole memory. The old `memory` table stays as is.
const upSql = `
CREATE TABLE IF NOT EXISTS memories (
    id BIGSERIAL PRIMARY KEY,
    level TEXT NOT NULL CHECK (level IN ('system', 'project')),
    project_id TEXT,
    kind TEXT NOT NULL,
    key TEXT NOT NULL,
    title TEXT,
    summary TEXT NOT NULL,
    memory TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'obsolete')),
    obsolete_reason TEXT,
    created_by TEXT,
    updated_by TEXT,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    CHECK (level <> 'project' OR project_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS memories_level_key_idx ON memories (level, COALESCE(project_id, ''), key);
CREATE INDEX IF NOT EXISTS memories_project_idx ON memories (project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS memories_bm25 ON memories USING bm25 (id, key, kind, title, summary, memory) WITH (key_field = 'id');

CREATE TABLE IF NOT EXISTS memory_reads (
    id BIGSERIAL PRIMARY KEY,
    memory_id BIGINT NOT NULL,
    agent_id TEXT,
    full_text BOOLEAN NOT NULL DEFAULT false,
    at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS memory_reads_memory_idx ON memory_reads (memory_id, at);
`;

export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: upSql }); },
    down: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: "DROP TABLE IF EXISTS memory_reads; DROP TABLE IF EXISTS memories;" }); },
};
