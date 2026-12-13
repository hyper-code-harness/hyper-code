# issues

A Linear-style issue tracker for Hyper. Issues are assigned to people and to agents; an assigned or @mentioned agent
gets the issue in its chat and works on it with the same functions. How agents use it: `SKILL.md`.

## User interface

Open **Issues** from the ⌘K palette (`/rpc/issues.gridView`), or show a view on the canvas.

- **List** (`issues.gridView`) — every project or one; Active / Backlog / All tabs; grouped by status, project or
  nothing; ordered by priority, update, key, title or due date; search. Grouped by status, a row can be dragged into
  another group to change its status.
- **Board** (`issues.boardView`) — one project; columns by status (default), priority or assignee, picked in the
  toolbar. Drag a card between columns to change that field, or within a column to reorder.
- **Issue drawer** (`open: "HYP-42"` on either view) — title, Markdown description, properties, sub-issues, links,
  files and one activity feed of comments and changes. In the comment box `@` suggests people and agents and `#`
  suggests issues; they render as a face chip and a link. Drop a file onto the issue to attach it.
- **New issue** — the `C` key or "＋ New issue"; "＋" on a column or group header starts in that status.

Views refresh live on every change (`@live issues`).

## Agents

- Adding an agent as an assignee sends it the issue (key, title, status, description, link) and wakes it, once.
- Removing it tells it to stop; closing the issue tells every assigned agent.
- A person's comment reaches every assigned agent. An agent's comment reaches another agent only when it @mentions
  it, so agents do not loop. An @mentioned agent that is not assigned gets that comment too.
- An agent never receives its own changes. Delivery is keyed by change batch and agent, so retries do not repeat.

## Database (schema `issues`, no foreign keys)

```sql
project        (project_id text PK,            -- public.projects.id or 'default'
                key text UNIQUE,                -- e.g. 'GEN', ^[A-Z][A-Z0-9]{1,9}$
                legacy_hyp_through int,          -- only the renamed default project has a cutoff
                statuses jsonb,                 -- [{ "name": "In Review", "category": "review" }, …] in board order
                fields jsonb,                   -- custom field definitions (later)
                created_at, updated_at)
counter        (project_id text PK, last_number int, created_at, updated_at)
milestone      (id bigserial, project_id, title, description, starts_at, due_at, closed_at, archived_at,
                created_at, updated_at)
issue          (id bigserial, project_id, number int, title, body, status text, priority int 0-4, labels text[],
                parent_id, milestone_id, due_at, fields jsonb, created_by_type, created_by_id,
                closed_at, archived_at, created_at, updated_at)   -- UNIQUE (project_id, number)
issue_order    (issue_id PK, project_id, position int, created_at, updated_at)
issue_assignee (issue_id, assignee_type, assignee_id, notified_at, created_at, updated_at)
                                                -- PK all three; index (assignee_type, assignee_id)
issue_link     (from_id, to_id, kind, created_at, updated_at)   -- PK all three; CHECK from_id <> to_id
comment        (id bigserial, issue_id, author_type, author_id, body, deleted_at, created_at, updated_at)
issue_event    (id bigserial, issue_id, batch_id uuid, actor_type, actor_id, kind, data jsonb,
                created_at, updated_at)
```

- **Ids** are `bigserial`; `issues.issue_key` combines the project prefix and issue number. The built-in
  `default` project uses `GEN` for new issues and keeps `HYP` through its migration cutoff. Old `HYP` project links
  open `GEN`; old `HYP-N` issue links still open only the original issues.
- **Numbers**: `counter` row per project, taken in the same transaction as the insert —
  `UPDATE counter SET last_number = last_number + 1 … RETURNING last_number`.
- **Who** is a pair `type` + `id` (`text`): `user` → `users.id`, `agent` → `agents.id`. No foreign keys;
  the functions check the ids, a missing person or agent is shown as "deleted".
- **Times** are `timestamptz`; every table has `created_at` and `updated_at`.
- **Statuses** are names from `project.statuses`, each with a **category** — a small fixed ontology
  (the same as Linear's workflow types):

  | category | meaning | default status |
  |---|---|---|
  | `backlog` | not planned | Backlog |
  | `todo` | planned, not started | Todo |
  | `started` | someone works on it | In Progress |
  | `review` | done by the assignee, waiting for a person | In Review |
  | `done` | finished | Done |
  | `canceled` | will not be done | Canceled |

  Code uses only categories: an agent moves its issue to the first `review` status; `done` and `canceled`
  set `closed_at`; milestone progress = done / (all − canceled). Names can be renamed freely.
- **Order** of issues on the board lives in `issue_order` — a separate table, so dragging a card
  does not touch the issue, its `updated_at` or its history. `position` is an `int` with gaps (1024, 2048…);
  when there is no gap left, one SQL renumbers the whole project.
- **Several assignees**, one `issue_assignee` row each.
- **Labels**: `text[]` in the issue; colour is computed from the name.
- **Links**: `blocks` and `duplicates` have a direction, `relates` is stored once (smaller id first);
  no reverse `blocks`; marking a duplicate closes it as canceled.
- **Sub-issues**: `parent_id`, same project, no cycles.
- **Milestones** are optional (`milestone_id` may be NULL); with dates they work as sprints.
- **Nothing is deleted**: issues, projects and milestones get `archived_at`, comments `deleted_at`.
  Lists hide archived by default.
- **History**: `issue_event`, one row per fact — `created`, `status`, `title`, `priority`, `due`, `milestone`,
  `parent`, `assignee.add` / `assignee.remove`, `label.add` / `label.remove`, `link.add` / `link.remove`,
  `body` (no old/new text, just "edited"). One call of `update` = one `batch_id`, shown as one entry in the feed.
- **Priority** as in Linear: 0 none, 1 urgent, 2 high, 3 medium, 4 low.

## Development

```bash
bun script/test.ts fast ./plugins/issues
```

Tests run against the test Postgres and apply the plugin migrations there. For a live hot-reload, apply
`20331201120100_issue_key_compat` first, reload and verify the compatible Issues functions, then apply
`20331201120200_issues_default_gen`. The second migration must not run while older readers are serving.
