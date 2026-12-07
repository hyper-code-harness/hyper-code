# Self-compaction mode

Status: accepted design, implementation in progress (owner: cfiz).
Sources: `docs/proposals/self-compaction-fable.md`, `docs/proposals/self-compaction-astra.md`,
SelfCompact, Complexity Trap, CTXAgent (arXiv 2610.34425), Chroma "Context Rot".

## Idea

The model manages its own context. The harness does not hide, summarise or drop anything on
its own (except the existing auto-compaction safety net). It gives the model three things:

1. **Numbers** — how much each result, each run and the whole context take, and how much of the
   window is left. Provider counts, not estimates.
2. **Tools** — `fold`, `compactSelf`, `recall`, `historySql`, `folds`, plus the existing
   `memory.write`.
3. **Prompts at safe moments** — a suggestion, never an order. "Keep it" is a valid answer.

Frontier models can do this without a rubric (CTXAgent: live context mostly under 100K, no
significant score drop, 34–49% lower cost for Opus 5.5).

## Switch and settings

Per-agent flag, default from a global setting, overridable per agent in the ⓘ panel and by
`/selfcompact on|off`. Turning it off keeps existing folds and stops new prompts.

| setting | default | meaning |
|---|---|---|
| `selfCompaction` | `off` | mode on/off |
| `selfCompactionDelta` | `min(30K, 15% of window)` | X — growth since the last cleanup that triggers a prompt |
| `selfCompactionPauseSec` | `150` | human silence before the sleep turn (prompt cache lives ~5 min) |
| `selfCompactionCritical` | `90%` of window | the only threshold that interrupts a run |
| `autoCompactWindowPercent` | existing | safety net: ordinary auto-compaction |

## What the model sees

- **Index** `[#idx]` on everything foldable: tool results, assistant turns, incoming messages
  (human, other agents, team updates, job reports, wakes). Harness lines (world state, status
  line) get no index. Added when the request is built, not stored; the cache prefix is stable.
- **Size** on each tool result: `[#44 · 12K]`.
- **Context line** at the end of each iteration:
  `Context: run +41K (threshold 30K) · total 169K · 38% of window left (31K to auto-compaction)`.
- **Folded piece**: `[#13–#40 folded · cl-7] lesson … · constraints …`.
- **Folded human message**: `[#12 human · folded · recall("#12")]` — a pointer stays in place.

## Tools

| tool | does | refused when |
|---|---|---|
| `fold({ from, to?, lesson, constraints?, unverified? })` | replaces #from–#to with the lesson. `to` defaults to the last closed step; one large result is a valid piece | empty lesson · overlaps a fold · open tool call/result pair · contains the unanswered human message · saving < cache cost |
| `compactSelf({ state, next, keep })` | hands the whole context over as a stage summary; `keep` lists indices kept verbatim | another compaction running |
| `recall("…")` | `"#44"` whole step · `"#44:2000"` from offset · `"#13-#40"` table of contents · `"cl-7"` a cleanup · any other text = search over the whole history | — |
| `historySql({ sql })` | read-only SELECT over `my_messages` and `my_cleanups` | not a SELECT · timeout |
| `folds()` | list of folds: range · lesson · constraints · size | — |

The lesson is written by the model itself, in the same turn (warm cache, no extra summariser).
The tool description and the mode prompt ask the model to state in the lesson what changed in
the world — files, commits, database writes, messages sent — when that matters later. The
harness does not build receipts.

Human messages may be folded. `constraints` carries the person's requests and limits ("do not
change the DB schema") so they survive the fold; the pointer stays; the newest unanswered human
message cannot be folded.

In this mode the prompt says: for your own context use `fold` / `compactSelf`, not
`agent.compact` (that one is for other purposes).

### historySql views

`my_messages(idx, role, type, tool, args, size, ts, content)` — the agent's whole line
including a fork's inherited prefix, only this agent. `tool`/`args` are joined from the
assistant's `tool_calls`, so no JSON work in queries. `my_cleanups(id, reason, at, before,
after, status, folds, lessons, memory)`. Read-only role, statement timeout, row limit, long
`content` truncated (full text via `recall`). Full-text search uses the existing paradedb
`messages_bm25` index. Examples, tried on the live table (1–130 ms):

```sql
select idx, left(content, 90) from my_messages where role = 'user' and type = 'message' order by idx desc limit 5;
select idx, role, left(content, 120) from my_messages where content ilike '%CTXAgent%' order by idx;
select idx, paradedb.score(id) s, left(content, 80) from my_messages where content @@@ 'compaction' order by s desc limit 5;
select idx, tool, size from my_messages where tool = 'bash' and content like '[exit %' order by size desc limit 10;
```

A `snippet(content, term)` helper returns text around a hit.

## When the harness prompts

The unit is a **run** — from one human message to the agent's reply. The trigger is growth Δ
since the last cleanup, measured by provider usage, not window fill.

| occasion | condition | where | action |
|---|---|---|---|
| human pause | run ended, Δ ≥ X, human silent `selfCompactionPauseSec` | `agent.wake` set at end of run | sleep turn |
| end of run | Δ ≥ X | `run.ts`, after the last reply | prompt with the next request |
| critical | context ≥ 90% of window | `run.ts`, nearest safe point | prompt mid-run: "10% left — fold now or auto-compaction follows" |
| safety net | `autoCompactWindowPercent` | `autoCompactIfNeeded` | ordinary auto-compaction |

Safe point: every tool call has its result, nothing is streaming, no compaction running.
The harness does not interrupt a run except at 90%.

Prompt text (a suggestion):

```
Context: this run added +41K since last cleanup (#41→#63), 38% of the window left.
Largest: #44 log 12K, #47 bun test 9K.
You decide: if a piece is finished — fold / compactSelf / memory.write; if you still need it,
keep it — "keep" is fine and you won't be asked again until the next +30K.
```

Any cleanup or a "keep" answer moves the baseline; the next prompt comes after another +X.

## Sleep turn

1. A run ends with Δ ≥ X → `agent.wake` after `selfCompactionPauseSec`. A new human message cancels it.
2. The wake runs a service turn in a **hidden fork** of the current context revision (like a
   subagent: not in the rail, not in the chat). The model sees the Δ report and may fold,
   compactSelf, write memory, or do nothing. It writes nothing to the chat.
3. The result is a draft generation, applied atomically only if the revision did not change
   (`sleep_context`). The fork is then deleted.
4. Human wrote during the sleep → the fork is always discarded; memory writes stay.
5. "Nothing to do" → baseline moves, next sleep after another +X.

## Cleanups have ids

Every cleanup (sleep, end of run, critical, model's own fold) gets an id such as `cl-7` and a
row: agent, reason, time, size before → after, context revision, status (applied / discarded /
nothing done). `fold`, `compactSelf` and `memory.write` made inside it carry `cleanup_id`.

- **Chat**: one quiet event line, not in the model context:
  `🧹 cleanup cl-7 · folded #13–#40 · wrote notes/queue-claim.md · 169K → 92K`.
- **Card** on click: reason and numbers; each fold with range, lesson, constraints and a link to
  the originals; memory notes written; for "keep", what was kept and why.
- **Undo** in the card: restore the context revision from before the cleanup. Memory stays.
- **Model**: `folds()`, the context line and `recall("cl-7")`.
- **Metrics**: the same table — cleanups by reason, tokens saved, undone by a human, later
  `recall` of folded pieces.

## Guarantees

- Nothing is deleted: a fold is a new projection generation; originals stay in `messages`.
- Tool call/result pairs are never split.
- An invalid call is refused with a reason and changes nothing.
- Folding is not undoing: files, messages and jobs stay as they are.

## Measured baseline (30 days, estimate: chars/4, image ≈ 1.5K)

| model | runs | iterations p50/p90/max | growth p50/p90/max | runs > 30K |
|---|---|---|---|---|
| fable 5.2 | 385 | 4 / 44 / 380 | 2.2K / 51K / 425K | 14% |
| gpt-6 astra | 496 | 7 / 40 / 357 | 3.0K / 34K / 162K | 11% |
| gpt-6.2 astra | 298 | 4 / 41 / 241 | 1.4K / 31K / 205K | 10% |
| opus 5.5 | 4901 | 4 / 22 / 753 | 1.5K / 14K / 414K | 4% |

Iterations are small (fable p99 6.2K, max 13K); long runs are hundreds of small steps. Hence one
trigger (run growth) and no "heavy iteration" threshold. Image base64 counted as text inflated
old estimates to 200–330K per iteration — fixed in step 0.

## Implementation steps

0. **Honest size.** Images by provider rules, not base64 length. Record provider usage per
   request. Fix the model window table (`compaction.contextWindow`). Settings and the per-agent
   flag with the ⓘ toggle and `/selfcompact`.
1. **Visibility.** Indices and sizes in the projection, the context line, Δ baseline.
2. **Fold.** `fold`, `folds`, `recall`, cleanup rows with ids, chat line and card, undo.
3. **History.** `my_messages` / `my_cleanups` views, `historySql`, `snippet`.
4. **Prompts.** End of run and critical 90%, mode prompt text.
5. **Sleep turn** in a hidden fork.
6. **compactSelf**, then measure on real chats.

Out of scope: harness-side auto-hiding of old outputs (Complexity Trap) — kept as a fallback if
measurements show models do not manage.
