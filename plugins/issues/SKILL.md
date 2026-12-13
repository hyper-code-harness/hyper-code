---
name: issues
description: "Linear-style issue tracker inside Hyper: projects with their own keys (HYP-42), statuses, priorities, labels, due dates, sub-issues and links; issues are assigned to people and agents, and assigned or @mentioned agents get the issue in their chat. Use to plan work, hand an issue to an agent, report progress on it, or show a board or list on the canvas."
---

# Issues

An issue tracker that looks and works like Linear and treats agents as assignees. Data lives in the PostgreSQL schema `issues`; the plugin creates it on install. Everyone signed in sees every issue: there are no per-issue permissions.

## Concepts

- **Project** — a Hyper project (`projects` table) or the built-in «Общие задачи» (`GEN`). Each project has a key, a counter and an ordered list of statuses. Pass `project` as the key, the Hyper project id or its slug; omitted means `GEN`. `HYP` is a project alias, but existing `HYP-N` issues keep their keys. Use Hyper Core (`HYPE`) for work on the Hyper core.
- **Issue** — addressed by its key, `HYP-42`, never by the internal id. Priority is Linear's: 0 none, 1 urgent, 2 high, 3 medium, 4 low.
- **Status** — a name from the project plus a category: `backlog`, `todo`, `started`, `review`, `done`, `canceled`. A done or canceled status closes the issue; leaving it reopens the issue.
- **Assignee** — `user:<id>` or `agent:<id>`, several per issue.
- **Actor** — who made a change is taken from the call: an agent's change is `agent:<id>`, a page's is `user:<id>`. Do not pass it.
- **History** — every change of one call is one batch in the issue's activity feed, next to comments.

## Workflows

**Plan work.** `issues.create({ title, body?, project?, status?, priority?, labels?, assignees?, due?, parent? })` returns the issue with its key. Change it with `issues.update({ key, … })`: labels and assignees change through `add*` / `remove*` lists, so two writers do not overwrite each other; `due: null` and `parent: null` clear a field. Find issues with `issues.list({ project?, category?, assignee?, label?, q? })` (`assignee: "me"` for your own, `category: "open"` for not closed) and read one with `issues.get({ key })`.

**Hand an issue to an agent.** Add `agent:<id>` to `assignees` (or `addAssignees`). The agent gets the issue in its chat once and is woken. Removing it tells it to stop; closing the issue tells every assigned agent.

**Work on an issue as an agent.** Report with `issues.comment({ key, body })`, move it with `issues.update({ key, status })`, and finish by moving it to the review status (`In Review`), not `Done` — a person closes it. Your own changes never come back to you.

**Talk to another agent or a person.** Write `@<id>` in a comment (`@cfzh`, `@niquola`). A person's comment reaches every assigned agent; an agent's comment reaches another agent only when it @mentions it, so agents do not wake each other in a loop. A mentioned agent that is not assigned still gets that comment. `#HYP-7` or a bare `HYP-7` in a comment links the issue.

**Organise.** `issues.move({ key, status?, before?, after? })` changes the status and the board position. `issues.link({ from, to, kind })` with `blocks`, `duplicates` or `relates`; a duplicate is canceled. `issues.archive({ key })` hides an issue and keeps its key and history; `restore: true` brings it back. `issues.setStatuses({ project?, statuses, rename? })` edits a project's statuses and refuses to drop one that still has issues.

**Files.** `issues.attach({ key, files })` stores files with the issue (up to 20, 50 MB each), `issues.attachments` lists them, `issues.detach` removes one. In the UI a file dropped onto an issue is attached.

## Showing issues

Both views are `@view` pages that refresh themselves on every change. Open them on the canvas:

- `canvas.show({ args: { fn: "issues.gridView", params: { project?, category?, group?, q? } } })` — the list across projects, grouped by status or project. With `group: "status"` a row can be dragged into another status group.
- `canvas.show({ args: { fn: "issues.boardView", params: { project?, group? } } })` — the board; columns by `status` (default), `priority` or `assignee`. Dropping a card into a column sets that field.
- Add `open: "HYP-42"` to either to show the issue in a drawer on the right; `open: "new"` opens the New issue form.

The Issues page is also in the ⌘K palette.

## Boundaries

- Nothing is deleted: archive instead.
- Agent notifications go through Hyper's agent delivery and are keyed per change batch, so a retry does not wake an agent twice.
- Writes from pages require the CSRF token; there is no public or anonymous access.
