# Drawing: the main function and its pure draw

How anything that draws is written in Hyper — a chip, a badge, a popup, a section, a page — so that a test
checks words instead of markup and a design board draws the real code without a database. Read this before
writing a function that returns HTML, and before moving an existing one.

The rule was decided on 29.11 (Nikolai, with byss) and is the same in health-workspaces, where it was written
first: `~/health-workspaces/docs/components-model-draw.md` is the source. This page says it for Hyper.

Related: [ui-design-system.md](ui-design-system.md) (the `w.*` widgets a draw places),
[canvas-views.md](canvas-views.md) (`@view` pages), [live-updates.md](live-updates.md) (live regions).

## Why

**Tests on the model.** What a component says is checked on data, not on HTML: the test writes the record to
the test database, gets the model back and compares words, numbers and states. No markup is involved, so a
layout change does not break it.

**The real drawing on design boards.** A Wireframer board has an empty `ctx.state` and no database
(`plugins/wireframer`). It calls the real `xDraw` with a model written by hand, so the board runs the same code
as the chat a person sees — no look-alike copy that drifts.

Every rule below exists for these two things.

## How it works

```ts
// The model is what the person sees, as data. Its type is the draw's opts.
type Model = Parameters<Context["fns"]["mod"]["xDraw"]>[0];

// The draw: pure, model → HTML.
mod.xDraw(model: Model): string

// The main function: the name and opts callers already use. Reads, builds the model, draws.
mod.x(opts): Promise<string>
// with the flag it returns the model and draws nothing:
mod.x({ ...opts, onlyModel: true }): Promise<Model | null>

// Who calls what:
//   a page, a route  → mod.x(opts)                          HTML
//   a read test      → mod.x({ ...opts, onlyModel: true })   data, not HTML
//   a test, a board  → mod.xDraw({ ...a model by hand })      no database

// Always true:
//   mod.x(opts)  ≡  mod.xDraw(await mod.x({ ...opts, onlyModel: true }))
```

Both lie side by side, in one folder:

```
chat/modelChip.ts         chat/modelChipDraw.ts
agent/planBadge.ts        agent/planBadgeDraw.ts
jobs/badge.ts             jobs/badgeDraw.ts
```

There is no separate `xRead`, no `xBuild` and no model type file.

## The model: everything drawn, and nothing else

**Everything that is drawn is in the model**, final: every word, number, date, link and state (the tone of a
chip, running, late). The draw has nothing to work out. **What is not drawn is not in it**: no agent object, no
database row, no raw code, no field "just in case". An id stays only when it lands in the markup — in a link, a
popup's params or a `data-*` marker.

```ts
// right: exactly what is on the screen
{ agentId: "ab", status: "working", count: "1/3", tone: "info", title: "Release · 1 of 3 tasks done · now: Test it — click to open" }

// wrong: extra, none of this is on the screen
{ agentId: "ab", agent, plan, tasks }

// wrong: missing, the draw would have to count, choose a colour and write the sentence
{ agentId: "ab", title: "Release", tasks: [{ title: "Test it", status: "active" }], paused: false }
```

The model's type is `xDraw`'s opts, each field with its JSDoc and an example of what it says. When the place
is not drawn at all (no running jobs, an unknown agent, a chat the reader may not see), the model is `null`,
`xDraw` is not called and the main function returns `""`.

Markup another component drew may be a field (a part a plugin registered, rendered Markdown, a child's
badge). The draw places it as it is; the model test does not assert that field, because that component's own
test does. A board fills it by calling that component's `Draw`.

## What comes from outside

The model depends only on the record and the opts. **Time comes in as an opt** (`now`, ms since epoch,
`@default Date.now()`), and one `now` goes into everything that depends on it, so a test sets it and does not
depend on the machine's clock. A function that reads nothing but the clock needs no second function: with
`now` as an opt it is already pure (`ui.wakeTimer`, `ui.planTaskRow`, `ui.parkedCard`, `ui.usageDial`), and the
one that composes such parts hands its own `now` down (`ui.agentMetaPanel` → `ui.agentMetaSection`). Who is
signed in comes through the session, as everywhere in Hyper; the check
("may this person see the chat") is made by the main function, and its answer is in the model.

## The draw only places

The draw reads nothing, formats nothing, joins nothing, filters nothing and decides nothing. It places the
model's fields into the kit's widgets (`w.*`). The only `if` it may have is "this field is there / it is not".

```ts
// agent/planBadgeDraw.ts
export default function (ctx: Context, _session: Session | null, opts: {
    /** Chat whose plan popup the element opens. */
    agentId: string;
    /** State of the plan, kept on the element for automation: none, working, waiting, paused or done. */
    status: string;
    /** Tooltip and accessible name: "Release · 1 of 3 tasks done · now: Test it — click to open". */
    title: string;
    /** Finished and all tasks, "2/4"; absent when the chat has no plan. */
    count?: string;
    /** Colour of the pill: info while working, success when done, neutral otherwise. */
    tone?: types.w.Tone;
}): string {
    const action = { popup: { method: "agent.planPopup", params: { agentId: opts.agentId } } };
    const marks = { action: "plan", entity: "agent", id: opts.agentId, status: opts.status };
    return opts.count
        ? ctx.fns.w.badge({ text: opts.count, tone: opts.tone, action, title: opts.title, marks })
        : ctx.fns.w.iconButton({ icon: "list-checks", label: opts.title, action, marks });
}
```

A draw may not touch `procs.db.*`, `ctx.state`, `ctx.env`, the session, files or the network; it may not call
`Date.now()`, `new Date()` without an argument or `Math.random()`; and it may not call a function that does
any of these. The widgets hold to the same: `w.time` counts "ago" from the `now` it is given, `w.avatar`,
`w.agentRow` and `w.personChip` take the agent or the person as opts (`agent.brief` reads an agent's title,
icon, model and state for them), `w.todo` reads a running item's clock from `now`. One still reads —
`w.markdown` (through `markdown.render`) — do not call it from a draw.

What a widget does with its opts is the widget's business: `ui.modelLogo` picks the provider's logo from the
route, `w.ring` draws an arc from a number. The model gives them the value; it does not hold the SVG.

## The main function reads, builds and draws

Two overloads give the exact type through `ctx.fns` (`Injected<F>` in `src/procs/dev/genTypes.ts` keeps
both): with `onlyModel: true` the model, without it the HTML. No `as` anywhere.

```ts
// agent/planBadge.ts
type Model = Parameters<Context["fns"]["agent"]["planBadgeDraw"]>[0];
type Opts = {
    /** Chat whose plan is drawn. */
    agentId: string;
    /** Return the model instead of drawing it — a test reads the words, not the HTML (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/** …the JSDoc of the function, on the first overload… */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model | null>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<string>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<string | Model | null> {
    const model = await read();
    return opts.onlyModel ? model : model ? ctx.fns.agent.planBadgeDraw(model) : "";

    async function read(): Promise<Model | null> {
        const agentId = String(opts.agentId ?? "");
        if (!agentId || !(await ctx.fns.jobs.canSee({ agentId }))) return null;
        const agent = (ctx.state as any).agent?.[agentId] ?? await ctx.fns.session.load({ id: agentId });
        if (!agent) return null;
        const tasks: any[] = agent.scratchpad?.plan?.tasks ?? [];
        if (!tasks.length) return { agentId, status: "none", title: "No plan — click to add tasks" };
        // … count, state, the sentence of the tooltip …
        return { agentId, status, count: `${done}/${tasks.length}`, tone, title };
    }
}
```

A function the app popup opens answers a `Response`, not a string: its draw returns the popup's HTML
(`ui.popupContent` of the body), the main function wraps it — and answers 404 for a model that is `null`
(`chat.renamePopup`, `agent.effortPicker`). One that also applies a change does it first and then says the model
(`agent.planPopup`, `agent.goalPopup`: `onlyModel` gives the model after the change, `null` where the popup closes
instead).

What a popup says when it cannot show its content — "Not your chat.", "No job j_9 in this chat." — is a field of
the model too (`problem`), drawn in place of the content: the refusal is a word the main function chose, and a test
reads it as one (`agent.teamPopup`, `jobs.popup`). A notice about what the last action did (`notice`: "Stopped
j_12.") arrives as plain text; the draw escapes it like any other word.

The flag only stops the function one step early. After the draw the main function adds nothing to the result,
so everything seen on the screen went through the model. A route (`$route_`) takes a request and returns a
`Response`, so the flag is not on it: it is on the main function the route calls. `@view` pages are main
functions like any other.

The function's metadata (`runtime.docs.get`, the parameter schema, `POST /rpc`) is read from the declaration
with the body and the `type Opts` beside it; the JSDoc goes on the first overload.

## A page made of parts

A page's main function gathers its parts' models by calling their main functions with `onlyModel: true`. The
page's draw calls only the parts' pure `Draw`s and never their main functions, which read. The whole page then
draws on a board from one model.

```ts
// chat/composer.ts — the main function of the chat's message box
const part = { agentId, onlyModel: true } as const;
const chip = await ctx.fns.chat.modelChip(part);
if (!chip) return null;                      // no such agent: no box
return {
    agentId, chip,
    goal: await ctx.fns.agent.goalBadge(part),
    plan: await ctx.fns.agent.planBadge(part),
    // … team, jobs, ring, stop …
};

// chat/composerDraw.ts — pure
metersHtml: region("goal-badge", `/agent/${id}/goal-badge`, opts.goal ? f.agent.goalBadgeDraw(opts.goal) : "")
          + region("plan-badge", `/agent/${id}/plan-badge`, opts.plan ? f.agent.planBadgeDraw(opts.plan) : "")
```

A part that refreshes itself is a live region (`ui.live`, itself pure). The page's draw emits the region
around the part's `Draw` (`chat.composerDraw`), also when the part's model is `null` — that is where the part
appears later; the region's route calls the part's main function. A part that is its own region carries the
`url`, `topic` and pace in its model (`agent.statusBarDraw`).

A part that is not a model yet may ride along as markup in a field (`inject.trigger` in `chat.composerDraw`),
until it gets its own pair. What is already pure and reads nothing needs no second function.

## Tests

The draw: on a model written by hand, on `mkDrawCtx()` (`src/_testCtx.entry.ts`) — the ctx a board has: the
whole registry, empty `ctx.state`, no session — so a draw that reads fails its test.

```ts
// agent/planBadgeDraw.test.ts
const ctx = await mkDrawCtx();
const html = ctx.fns.agent.planBadgeDraw({ agentId: "a1", status: "working", count: "1/3", tone: "info", title: "Release · now: <b>" });
expect(html).toContain(">1/3</button>");
expect(html).toContain("now: &lt;b&gt;");
```

The main function: on the test database (`mkTestCtx()`). The test checks the model, not the HTML, and once
checks that the HTML is exactly the model drawn.

```ts
// agent/planBadge.test.ts
await ctx.fns.session.plan({ agent, title: "Release", tasks: [{ id: "build", title: "Build it" }, { id: "test", title: "Test it" }] });
const model = await ctx.fns.agent.planBadge({ agentId: agent.id, onlyModel: true });

expect(model).toEqual({ agentId: agent.id, status: "working", count: "0/2", tone: "info", title: "Release · 0 of 2 tasks done · now: Build it — click to open" });
expect(await ctx.fns.agent.planBadge({ agentId: agent.id })).toBe(ctx.fns.agent.planBadgeDraw(model!));   // nothing past the model
```

`src/chat/modelChip.test.ts` also holds the type check of a pair, compiled by `tsc`: a plain call is a
`string`, `onlyModel: true` is the model, and assigning the model to a `string` is an error.

## Moving existing code

- **Only new code and code being touched.** Nothing is rewritten in bulk: a component moves to this scheme
  when it is changed or a board needs it.
- **Every rewrite is proven.** Before the change, save what the main function returns for many live agents,
  picked to cover its states, with `now` fixed. After it, the output must match byte for byte. Where the data
  moved between the two calls (a running agent), the old code is called again beside the new one.

Done so far — the chat's message box and its first popups. Each was compared byte for byte on live agents (272
to 359 of them), old code against new:

| main function | draw |
|---|---|
| `chat.modelChip` | `chat.modelChipDraw` |
| `chat.contextRing` | `chat.contextRingDraw` |
| `agent.planBadge` | `agent.planBadgeDraw` |
| `agent.goalBadge` | `agent.goalBadgeDraw` |
| `agent.teamBadge` | `agent.teamBadgeDraw` |
| `jobs.badge` | `jobs.badgeDraw` |
| `agent.renderStatusBar` (takes `now`) | `agent.statusBarDraw` |
| `chat.composer` — the box itself, a page of the seven parts above | `chat.composerDraw` |
| `agent.effortPicker` | `agent.effortPickerDraw` |
| `chat.renamePopup` | `chat.renamePopupDraw` |
| `chat.iconPopup` | `chat.iconPopupDraw` |
| `agent.planPopup` (takes `now`) | `agent.planPopupDraw` |
| `agent.goalPopup` | `agent.goalPopupDraw` |
| `agent.teamPopup` | `agent.teamPopupDraw` |
| `agent.systemPromptPopup` | `agent.systemPromptPopupDraw` |
| `jobs.popup` — the list, or one job with its log | `jobs.popupDraw` |
| `agent.modelPickerHtml` — the picker's body, also in the new-agent form | `agent.modelPickerHtmlDraw` |
| `agent.modelPicker` — the popup around it | `agent.modelPickerDraw` |

## Not checked by a rule yet

Nothing but the tests and review holds a draw to this today: there is no `code.quality` rule for it. A draw
that reads fails its `mkDrawCtx()` test; a draw that formats or decides is caught only by a reader.
