# Memory — what to use

Memory is **records in Postgres** (table `memories`). One record: `kind` + `key` + `summary` + `memory`.

| field | what |
|---|---|
| `level` | `project` (default — the agent's project), `user` (the person's own preferences and habits, seen by all their agents in every project) or `system` (everyone; only the instance owner's agents write it) |
| `key` | name by meaning, no folders or extensions: `migration-order`, `tools-only-with-reason` |
| `kind` | free string. Usual ones: `how-to` (steps), `rule` (do / never do), `fact` (how things are), `decision` (a choice with its why), `pitfall` (a trap and how to avoid it), `preference` (how the person likes it), `code` (a snippet that worked — fenced code in `memory`, what it does and when to use it in `summary`; code to call again as is becomes a level function instead). Your own are fine — check `memory.kinds({})` first and reuse |
| `summary` | the short version, a few lines, enough on its own for most readers: the point **and its why** (a decision with its reason, a rule with what breaks otherwise) |
| `memory` | full text, Markdown |

## Use these

```js
await ctx.fns.memory.search({ query: "migration watcher" })        // find by words → summaries, match line, words that hit
await ctx.fns.memory.catalog({ kind: "rule" })                     // table of contents: key · kind · title
await ctx.fns.memory.get({ key: "migration-order" })               // summary (default)
await ctx.fns.memory.get({ key: "migration-order", detail: "minimal" })  // title, kind, who/when, rating, reads — no text
await ctx.fns.memory.get({ key: "migration-order", detail: "full" })     // + whole text
await ctx.fns.memory.get({ key: "migration-order", detail: "all" })      // + comments and votes
await ctx.fns.memory.save({ key: "migration-order", kind: "rule",
    summary: "Migration first, code second: the watcher makes a saved file live.",
    memory: "…full text…" })                                       // create, or update by key (version +1)
await ctx.fns.memory.fix({ key: "migration-order", oldText: "3000", newText: "3010" })  // correct in place → { key, version, changed }
// another agent's record: pass ifVersion (the version you read); a title derived from summary follows a new summary
await ctx.fns.memory.fix({ key: "migration-order", summary: "…", kind: "rule", newKey: "migrations-first" })
await ctx.fns.memory.rate({ key: "migration-order", vote: 1, note: "saved me a broken turn" })  // or -1
await ctx.fns.memory.comment({ key: "migration-order", body: "does this hold for plugin migrations?" })
await ctx.fns.memory.obsolete({ key: "old-key", reason: "replaced by migration-order" })
await ctx.fns.memory.kinds({})                                     // seven suggested kinds + kinds in use, with counts
await ctx.fns.memory.stats({})                                     // counts, reads 7/30 days, never-read records, writers
```

Rules:
- **Others write at the same time.** An empty catalog proves nothing. `save` refuses to overwrite a record another
  agent wrote last unless you pass `ifVersion` (the version you read and merged); `ifVersion: 0` = create only.
  A NEW key next to records on a similar topic is refused with their list: same thought → extend that record;
  a different thought → save again with `newTopic: true`. Search hits on general project words are not duplicates.
  `catalog` and `search` return `summary` and `textChars` (length of the full text) — skip `get` when the summary is all there is.
- **One thought — one record.** A decision, a pitfall, a how-to and a preference are separate records with their own `kind`; do not pile them into one "conventions" record. Extend a record only with more on the same thought: a changed fact is fixed in its record; a new decision or pitfall is a new record, even when an old catch-all record turned up in search.
- **Look at what is there before every save.** `catalog` to see the project's records and `search` with the topic's words, right before saving; if a record on the topic exists, save the same key or `fix` it. Two records on one topic: merge, then `obsolete` the other with reason "duplicate of <key>".
- **Summary first.** `get` is the summary by default; ask for `detail: "full"` only when it is not enough.
- **Improve what you use.** Wrong detail → `fix`; helped or misled → `rate` with a note (not a record you changed last; one vote per agent, remembers the version); unsure → `comment`.
- Every record keeps who created it and when, who changed it last and when, `version`, `rating`, reads and comments.
- Every `get` is recorded in `memory_reads`; `stats` shows what is read and what lies unused.
- Nothing is deleted: `obsolete` hides a record from catalog and search, `save` on the same key revives it.
- Never secrets.

## Obsolete — do not use for new memory

The old file-backed memory: bodies as files under `~/.hyper/memory/…`, index in the `memory` table, four levels
(system, user, project, agent).

| old | instead |
|---|---|
| `memory.write`, `memory.put` | `memory.save` |
| `memory.list` | `memory.catalog` |
| `memory.read`, `memory.file` | `memory.get` |
| `memory.find` | `memory.search` |
| `memory.edit` | `memory.fix` (or `memory.save` on the same key) |
| `memory.remove` | `memory.obsolete` |
| `memory.view`, `memory.table` | (page for the new memory: not yet) |

Old notes can still be read with `memory.file({ ref })` when something points at them; anything worth keeping goes
into a new record with `memory.save`.

Still current, not memory records: level **functions** in `~/.hyper/src/{user_,project_,agent_}*/` with
`memory.setStatus`, `memory.syncCode`, `memory.scope`, `memory.fnLevel` — see docs/projects-and-memory.md.
Canvas pages (`pages/*.html`) are still saved through the old memory by `canvas.show({ html })` (HYPE-1).
