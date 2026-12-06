# Issues — issue tracker for Hyper

Plugin `plugins/issues`, functions `ctx.fns.issues.*`, pages under `/issues`. Looks and works like Linear.
An issue can be assigned to **people and agents**. Everyone sees everything (no permissions in v1).

## Projects

Projects are Hyper projects (`public.projects`, id `text`). Issues adds its own settings per project in
`issues.project`. Issues without a project go to the built-in project `default` (key `HYP`).

## Database (schema `issues`, no foreign keys)

```sql
project        (project_id text PK,            -- public.projects.id or 'default'
                key text UNIQUE,                -- 'HYP', ^[A-Z][A-Z0-9]{1,9}$, never changes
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

- **Ids** are `bigserial`; the visible key is `HYP-42` = `project.key` + `issue.number`.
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

## Functions (v1)

- `projects({})`, `setProject({ project, key?, statuses? })` — statuses with `rename: { old: new }`;
  removing a status that has issues is an error without a rename
- `create({ project?, title, body?, status?, priority?, labels?, assignees?, due?, milestone?, parent? })` → `HYP-42`
- `get({ key })`
- `list({ project?, status?, category?, assignee?, label?, milestone?, q?, archived?, limit?, cursor? })`
- `update({ key, title?, body?, status?, priority?, due?, milestone?, parent?,
            addLabels?, removeLabels?, addAssignees?, removeAssignees? })` — one transaction with the issue row locked
- `move({ key, status?, before?, after? })` — board drag: status and position together
- `comment({ key, body })`, `activity({ key })` — comments and events in time order
- `link({ from, to, kind })`, `unlink({ from, to, kind })`
- `archive({ key })`, `unarchive({ key })`
- Later: milestones, custom fields, search with BM25.

Who did it is taken from the call: inside an agent → `agent:<id>`, from a page → `user:<id>`.
An assignee is written as `user:<id>` or `agent:<id>`.

## Agents

- Adding an agent as an assignee sends the issue to its chat (key, title, body, link) and wakes it;
  `notified_at` keeps it from being sent twice. Removing it or closing the issue tells the agent too.
- An agent never gets its own events. A comment by a person reaches every assigned agent;
  a comment by an agent reaches another agent only if it @mentions it — so agents do not loop.
- An agent works with the same functions and finishes by moving the issue to `review`.

## Relation to the `tasks` plugin

`tasks` is one table (description, todo/running/done, one agent chat). Issues covers it: "assign an agent"
is `tasks.start`. Plan: move the 2 existing tasks into Issues and retire `tasks` — after the owner agrees.

## UI (Linear)

- Sidebar: My issues · projects (Issues, Board). Inbox — later (needs notifications).
- **List** — rows grouped by status: priority · key · status icon · title · labels · assignees · date.
- **Board** — a column per status, drag a card to move it.
- **Issue** — title, description, sub-issues, Activity, comment box; properties on the right.
- **Assignee picker** — one search over people and agents, plus "New agent…".

Pages refresh live (`ui.live`, topic `issues:<project>`).

## Steps

1. Schema, functions, tests.
2. List and issue pages, agent notifications.
3. Board, assignee picker, My issues.
