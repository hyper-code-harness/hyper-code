# Draw functions: drawing apart from reading

How a piece of a screen is split so that a design board and a test can draw it without a database. Read this
before writing a function that returns HTML, and before moving an existing one.

Related: [ui-design-system.md](ui-design-system.md) (the `w.*` widgets a Draw is made of),
[canvas-views.md](canvas-views.md) (`@view` pages), [live-updates.md](live-updates.md) (live regions).

## The rule

A component `x` is two functions in the same module:

| name | what it does | reads? |
|---|---|---|
| `x(opts)` | the name everyone already calls. Checks access, reads (database, `ctx.state`, settings, the clock, other reading functions) and calls `xDraw`. No markup of its own. | yes |
| `xDraw(opts)` | puts the values it is given into `w.*` widgets and returns HTML. | no |

```ts
// chat/modelChip.ts — reads
const agent = ctx.state.agent?.[id] ?? await ctx.fns.session.load({ id });
if (!agent) return "";
const caps = await ctx.fns.llm.reasoningCapabilities({ model }).catch(() => null);
const r = await ctx.fns.llm.resolveReasoningEffort({ model, effort }).catch(() => null);
return ctx.fns.chat.modelChipDraw({ agentId: id, model, effort, applied: r?.applied, supported: caps?.supported });

// a board, a test — no database
ctx.fns.chat.modelChipDraw({ agentId: "demo", model: "anthropic:claude-opus-4-5", effort: "high", supported: ["auto", "low", "high"] });
```

There is no model type and no third step. The opts of `xDraw` are the description of what it draws: each field
has its JSDoc there.

## Why

- **A board draws the real code.** A Wireframer board has an empty `ctx.state` and no database
  (`plugins/wireframer`, `render.entry.ts`). Before the split it had to redraw the model chip, the context ring
  and the send button by hand, as look-alikes that drift. With `xDraw` it calls the chat's own function.
- **Every state is one line.** A parked chat, an error, a context at 95 %, a model without effort levels: in a
  test or on a board each is a call with literal values, not a database to arrange.
- **Nothing is renamed.** `x` keeps its name, its route and its callers.

## What a Draw may not do

- Read: `procs.db.*`, `ctx.state`, `ctx.env`, the session, files, the network.
- Take the time itself: no `Date.now()`, no `new Date()` without an argument, no `Math.random()`. When the
  drawing depends on the time, `now` is a required opt (ms since epoch) and the reading function passes
  `Date.now()` — see `agent.statusBarDraw`.
- Call a function that does any of the above. `w.*` is the kit to draw with; a few widgets still read
  (`w.time` with `format: "ago"`, `w.avatar` with `agentId`, `w.agentRow`, `w.personChip`, `w.markdown`) — do not
  call those from a Draw until they take their data as opts.

`async` is allowed when the Draw awaits only functions that do not read (`w.code` highlights and is async).

## What goes where

- **Opts are plain values, not whole objects.** `modelChipDraw({ model, effort, supported })`, not `{ agent }`.
  The test: a board can write the opts by hand in a few lines. If it would have to fake an agent, a row or an
  event store, the opts are too wide.
- **Words, thresholds and formats stay in the Draw.** "Opus 4.5" from `anthropic:claude-opus-4-5`, "quiet 1m",
  the tone of the plan pill: the Draw decides them from the values, so a board shows how the real code says it.
  (health-workspaces puts the wording in `xRead` and gives `xDraw` final strings, because its inputs are FHIR
  resources a board could not write by hand. Hyper's inputs are already small — a model id, a count, a
  timestamp — so the simpler cut is enough. Add a pure `xBuild` only where one wording is needed by two
  drawings.)
- **Access and "the record is not there" stay in `x`.** `if (!(await jobs.canSee(…))) return ""` is not
  drawing. "Nothing to show for these values" is: `teamBadgeDraw({ working: 0 })` returns `""`.
- **Nested parts come in as HTML.** A parent does not call its children's reading functions. Its `x` calls the
  children's `x` and passes the results to `xDraw` in opts named `…Html`, the way `ui.chatComposer` takes
  `toolsHtml` and `metersHtml`.
- **Live regions.** `ui.live` is itself pure, so the Draw of a self-refreshing fragment emits its own region
  (`agent.statusBarDraw`). The route of the fragment calls `x`.
- **Routes and `@view` pages** are reading functions: they stay entry points and call `x` or `xDraw`.

## Tests

- `xDraw.test.ts`, beside the file, on `mkDrawCtx()` (`src/_testCtx.entry.ts`): the ctx a board has — the whole
  registry, empty `ctx.state`, no session — so a Draw that reads fails the test. Literal opts in, the words,
  states, links and escaping out. Every state the component has.
- One test that `x` gives exactly `xDraw` of what it read, on `mkTestCtx()` with the test database. HTML is not
  asserted a second time there.
- The tests `x` already has stay as they are: they prove the whole did not change.

## Moving an existing function

1. Save what it returns today on real agents — many, picked to cover its states.
2. Copy the drawing half into `xDraw.ts`, opts typed and documented; replace it in `x` with the call.
3. Compare: `x` must return the same bytes as before, agent by agent. A component that shows a running clock is
   compared only where two calls of the old code in a row agree.
4. Write `xDraw.test.ts`; run the existing tests of `x`.

## Moved so far

The chat's message box. Each was compared byte for byte, old against new, on 318 live agents.

| reads | draws |
|---|---|
| `chat.modelChip` | `chat.modelChipDraw` |
| `chat.contextRing` | `chat.contextRingDraw` |
| `agent.planBadge` | `agent.planBadgeDraw` |
| `agent.goalBadge` | `agent.goalBadgeDraw` |
| `agent.teamBadge` | `agent.teamBadgeDraw` |
| `jobs.badge` | `jobs.badgeDraw` |
| `agent.renderStatusBar` | `agent.statusBarDraw` |

## Not checked by a rule yet

Nothing but the tests and review holds a Draw to this today. The planned `code.quality` rule: a function named
`*Draw` may not read, take the clock, or call (through the call graph) a function that does. It needs the code
index to follow calls made through a short name (`const db = ctx.fns.procs.db; db.select(…)`), which it does
not see today.
