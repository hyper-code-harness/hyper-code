const upSql = `
CREATE SCHEMA IF NOT EXISTS issues;

CREATE TABLE IF NOT EXISTS issues.project (
    project_id text PRIMARY KEY,
    key text NOT NULL UNIQUE CHECK (key ~ '^[A-Z][A-Z0-9]{1,9}$'),
    statuses jsonb NOT NULL,
    fields jsonb NOT NULL DEFAULT '[]',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS issues.counter (
    project_id text PRIMARY KEY,
    last_number int NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS issues.milestone (
    id bigserial PRIMARY KEY,
    project_id text NOT NULL,
    title text NOT NULL,
    description text NOT NULL DEFAULT '',
    starts_at timestamptz,
    due_at timestamptz,
    closed_at timestamptz,
    archived_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS issues.issue (
    id bigserial PRIMARY KEY,
    project_id text NOT NULL,
    number int NOT NULL,
    title text NOT NULL,
    body text NOT NULL DEFAULT '',
    status text NOT NULL,
    priority int NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 4),
    labels text[] NOT NULL DEFAULT '{}',
    parent_id bigint,
    milestone_id bigint,
    due_at timestamptz,
    fields jsonb NOT NULL DEFAULT '{}',
    created_by_type text NOT NULL CHECK (created_by_type IN ('user', 'agent', 'system')),
    created_by_id text NOT NULL,
    closed_at timestamptz,
    archived_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (project_id, number)
);
CREATE INDEX IF NOT EXISTS issue_project_status_idx ON issues.issue (project_id, status) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS issue_parent_idx ON issues.issue (parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS issue_milestone_idx ON issues.issue (milestone_id) WHERE milestone_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS issue_labels_idx ON issues.issue USING gin (labels);

CREATE TABLE IF NOT EXISTS issues.issue_order (
    issue_id bigint PRIMARY KEY,
    project_id text NOT NULL,
    position int NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS issue_order_project_idx ON issues.issue_order (project_id, position);

CREATE TABLE IF NOT EXISTS issues.issue_assignee (
    issue_id bigint NOT NULL,
    assignee_type text NOT NULL CHECK (assignee_type IN ('user', 'agent')),
    assignee_id text NOT NULL,
    notified_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (issue_id, assignee_type, assignee_id)
);
CREATE INDEX IF NOT EXISTS issue_assignee_who_idx ON issues.issue_assignee (assignee_type, assignee_id, issue_id);

CREATE TABLE IF NOT EXISTS issues.issue_link (
    from_id bigint NOT NULL,
    to_id bigint NOT NULL,
    kind text NOT NULL CHECK (kind IN ('blocks', 'duplicates', 'relates')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (from_id, to_id, kind),
    CHECK (from_id <> to_id),
    CHECK (kind <> 'relates' OR from_id < to_id)
);
CREATE INDEX IF NOT EXISTS issue_link_to_idx ON issues.issue_link (to_id);

CREATE TABLE IF NOT EXISTS issues.comment (
    id bigserial PRIMARY KEY,
    issue_id bigint NOT NULL,
    author_type text NOT NULL,
    author_id text NOT NULL,
    body text NOT NULL,
    deleted_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS comment_issue_idx ON issues.comment (issue_id, created_at, id);

CREATE TABLE IF NOT EXISTS issues.issue_event (
    id bigserial PRIMARY KEY,
    issue_id bigint NOT NULL,
    batch_id uuid NOT NULL,
    actor_type text NOT NULL,
    actor_id text NOT NULL,
    kind text NOT NULL,
    data jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS issue_event_issue_idx ON issues.issue_event (issue_id, created_at, id);
`;

export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: upSql }); },
    down: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: "DROP SCHEMA IF EXISTS issues CASCADE" }); },
};
