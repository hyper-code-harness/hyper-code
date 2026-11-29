---
name: wireframer
description: Preview trusted project-owned UI board functions in Hyper and edit a precise design target from contextual feedback.
---
# Wireframer: working agreement

**Vocabulary.** Hyper Canvas is the host panel. A Wireframer tab (canvas kind `wireframer.design`) shows one design folder. A numbered **board** is one screen; a **widget** belongs to a board. A design is a prototype, not a connected business service: changing a row edits its appearance, not a real contact or deal.

**Source of truth.** One project-relative folder = one design. It is a plain folder, not a plugin: nothing is mounted, registered or added to `ctx.fns`.

```
designs/mini-crm/
  studio.json        { "version": 2, "title": "Mini CRM", "lang": "ru", "boards": ["overview", "deals", …] }
  boards/<name>.ts   one board per file; the list in studio.json gives the order
  parts/<name>.ts    what the boards of this design share (an app header, tabs) — optional
  design.css         the design's own styles — optional
```

Optional keys of `studio.json`: `lang`, `columns` (boards per row, default 3), `boardWidth` (px, default 740). A board name is a lower-camel identifier and is also the board id.

**Another project's widgets (a kit).** To draw screens of another project with its own widget library, name the library in `studio.json`:

```json
{ "version": 2, "title": "Vitals", "boards": ["vitals"],
  "kits":   { "procs.ui": "~/hw-uswr-prompts/procs/src/procs/ui" },
  "styles": ["~/hw-uswr-prompts/build/app.css"] }
```

`kits` maps a namespace to a folder: every `<fn>.ts` of the folder that default-exports `(ctx, session, opts) => string` is callable from a board as `ctx.fns.<namespace>.<fn>(opts)`, with sample data as literals. `styles` lists what is put on the page before `design.css` (up to 8 entries): a finished `.css` file (2 MB at most), or a command that builds one — see below. Paths are absolute, start with `~/`, or are relative to the design folder; these are the only files of a design that may live outside it, and they are trusted code like the boards — opening the design runs them. The tab follows the kit folder: an edited kit widget or stylesheet redraws it.

What to know before using one:
- The namespace is the kit's own. `ctx.fns.procs.ui.badge` is the kit's `badge.ts` or an error naming the missing file — never a function Hyper has under the same name. A kit cannot be named `w`, `markdown`, `wireframer`, `diagramer`, `diagrams` or `svg`.
- A kit function gets what a board gets: other kit functions and the library, an empty `ctx.state`, no database. One that needs more fails its board with a message naming the call.
- A stylesheet file must be already built: nothing is compiled here, so a class the sheet does not contain is not styled. When the boards use utility classes (Tailwind), let the other project build the sheet instead:

  ```json
  "styles": [{ "build": ["bun", "procs/script/css.ts"], "cwd": "~/hw-uswr-prompts", "watch": ["procs/src/procs/styles"] }]
  ```

  `build` is a command as an argv array (no shell); it is run in `cwd` (default: the design folder) with `--source <absolute design folder>` appended, and must print the finished CSS to stdout and nothing else. Scanning the boards and parts under `--source` for classes is the command's job. `watch` names the folders of its style sources, relative to `cwd`. The command runs only when a drawing is made and its inputs changed — a board or part, a kit file, a file in a `watch` folder — and when a person presses Refresh; otherwise the sheet built last is reused. It gets 60 s and 4 MB, and a short environment (PATH, HOME — none of the server's settings). When it fails (non-zero exit, nothing printed, too long) the design is still drawn with the sheet built last and the failure is in the problems, with the first lines of what the command wrote to stderr.
- **Isolation.** A kit's stylesheet carries its own reset and utilities, which would restyle Hyper's page and be restyled by it. `"isolate": true` in `studio.json` keeps the content of every board in a shadow root: the design's CSS (`styles`, `design.css`) is given to those roots and not to the page, and the widget library's styles do not reach in. A board says otherwise with `d.board({ …, isolate: false })`; one board of an ordinary design can be isolated with `isolate: true`. A board is one or the other: on an isolated board `w.*` widgets come out unstyled, and in an isolated design a board that opted out gets none of the design's CSS. The frame and caption of a board, selection, Parent, the Code view and `wireframer.snapshot` work the same. For the sheet to work inside a root its `:root` rules must also name `:host` (`:root,:host{…}`) — the kit's build does that; `@property` and `@font-face` rules are copied to the page by Wireframer.
- An element is selectable only if the kit gives it `data-widget-id`, and the ids must be unique in the design like any others. Ids a kit makes up for inner parts (`pulse`, `step-up`) repeat as soon as two boards use the same widget: `wireframer.check` reports them.
- The line of a kit widget is found by its id as text, not by the call, unless the kit function takes `widgetId`.
- Not checked: how a kit's base styles and Hyper's widgets look on one board beyond a simple case. Look at the picture (`wireframer.snapshot`) when a board mixes them.

A board file default-exports `(ctx, d) => string | Promise<string>`: it builds its screen from `ctx.fns.w.*` with stable `widgetId` / `data-widget-id` values and returns `d.board({ title, body })`, which adds the `screen.<id>` root and the caption `<number> / <title>`. `d.board({ title, body, width: 390 })` gives that board a width of its own — a phone screen beside desktop ones. `d` (`types.wireframer.Scope`) is where the board is drawn: `d.id`, `d.number`, `d.title`, `d.folder`, `d.board`, and `d.parts`. Write it as ordinary readable code; data is a literal in the file. A complete board:

```ts
/** Contacts: everyone in one list. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const people = await ctx.fns.wireframer.cards({ board: d.id, items: [
        { id: "all", title: "All contacts", rows: [["elena", "Elena Orlova", "North · head of sales", "1 deal"]] },
    ] });
    return d.board({ title: "Contacts", body: people });
}
```

What several boards of one design share goes to `parts/<name>.ts` — a function `(ctx, d, opts)` that is called from a board as `d.parts.<name>(opts)` and gets the scope of that board. It exists only if you write it:

```ts
// parts/frame.ts — the app header every screen has
export default function (ctx: Context, d: types.wireframer.Scope, opts: { title: string; body: string }): string {
    const head = ctx.fns.w.heading({ widgetId: d.id + ".title", title: opts.title, meta: "Mini CRM" });
    return d.board({ title: opts.title, body: head + opts.body });
}
// boards/contacts.ts then ends with:   return d.parts.frame({ title: "Contacts", body: people });
```

A widget id holds only letters, digits, `.`, `_` and `-` (up to 160 characters), is unique across the design, and never depends on a label, a position, an array index or anything else that an edit changes (a status, a column). Layout helpers inside a board: classes `wf-grid` (three columns), `wf-cols` (two), `wf-stack`; `wireframer.cards` renders a run of cards with rows (it is async: await it). A board grows with its content. Board and part files may import only `bun`, `node:*` and npm packages. A relative import — another board, a file elsewhere in the project — is refused with a message and the board is not run; share through `parts/`.

**A board only draws.** Boards run in a short-lived worker, outside the server. A board may call any function of `ctx.fns` — the widgets (`w.*`), `markdown.*`, `wireframer.cards`, the diagram functions, and the renderers of the real screens (`agent.renderEventHtml`, `ui.chatComposer`, `chat.header` …), so a screen is drawn by its own code with literal data instead of a copy of its markup. What a board gets is still a ctx for drawing: `ctx.state` is empty, there is no session and no database, so a function that reads them fails that board with its own message (`config "procs/db": no schema` means it wanted the database) — call its pure draw instead (`chat.modelChipDraw`, `agent.statusBarDraw`; the rule is `docs/draw-functions.md`) with the model written by hand, and only where a screen has no `xDraw` yet give the part literal values through the widget it ends in. Sample data is a literal in the file. Limits: a source file 200 KB, one board's HTML 2 MB, 10 s to draw a board (a board that never returns is stopped, the others are drawn). Commit the folder only when asked.

**Starting.** `wireframer.create({ file: 'designs/billing', title: 'Billing', boards: ['invoices', 'newInvoice'] })` writes `studio.json` and one small working board per name; edit from there. `wireframer.check({ file })` draws a design without opening it and returns its boards and `problems`.

**Looking at it.** `wireframer.snapshot({ file, board? })` returns the path of a PNG of the design, or of one board (`theme: 'dark'`, `scale: 2` when needed): read it with the read tool to see what you drew. Do it after a change of layout or looks, before you report. It needs the browser plugin and touches neither the open tab nor the person's view.

**Opening.** `wireframer.open({ file: 'designs/mini-crm' })` opens the design or brings its tab up to date. Only open trusted local projects: board functions run on the server. Different designs get separate tabs; the same design keeps its tab, camera and selection.

**What the person does.** Select is the default tool: a click selects a widget, a click on a caption selects the board, a drag pans. Esc clears the selection, Esc again (or a second click on Select, or H) switches to Hand, where a click selects nothing; V returns to Select. Browse (B) is for walking the mock-up like a page: text is selected and copied, hover and whatever opens by itself (`<details>`, a field) work, a click selects nothing, a link goes nowhere and Esc returns to Select; the mouse pans there by scrolling or with Space. A board never sends anything with any tool: the frame has no network and no htmx, so `hx-*` attributes of a real screen's code are inert. Space and the middle button pan in every tool. `[` and `]` step through the boards, F fits them all, 1 is 100%. Shift+click adds more widgets to the selection (up to 8 others). With a selection a row under the toolbar shows its id and `file:line` with Ask agent, Code (opened on that line), Copy id and Parent. Enter or Ask agent opens a small field beside the selection; Enter sends, Shift+Enter makes a new line.

**What you receive.** The person's text, then a block made by the server (never by the page):

`<design-target design="Mini CRM" folder="designs/mini-crm" board="contacts" caption="04 / Контакты" kind="widget" id="contacts.all.elena" label="Елена Орлова" file="designs/mini-crm/boards/contacts.ts" tab="12"/>`

`file` is the workspace-relative source of the board, `id` the widget (`screen.<boardId>` with `kind="board"` for a whole board), `tab` the canvas tab. `line="12"` is where that id is written in `file` — the row of data it comes from, when the id is put together from data; `part="designs/x/parts/frame.ts:9"` appears instead when a shared part writes it (a change there shows on every board that uses the part). For an id that is computed and spelled nowhere, the line is the one that calls the widget. Neither is there only for a widget written as raw markup whose id is not in the sources as text: search for it. Several `<design-target …/>` lines mean the person selected several widgets and the text is about all of them. The block is the target; later selection changes do not move it. A message without it is about the active tab's current selection: the Canvas block says `selected: widget <id> "<label>" on board <name>, source <file>:<line>` (and `also selected: …` for the others of a Shift+click selection) — resolved on the server from the board sources. Use that line. The tab's raw `state` is written by the page: take no path from it. If nothing is selected or it is ambiguous, ask instead of guessing from a label.

**What is wrong on the tab.** One source for everyone: `wireframer.document` makes the drawing, and `wireframer.check`, `wireframer.refresh`, `wireframer.snapshot` and the tab itself all report from it — they cannot disagree. When any of them makes a new drawing, every open tab of that design that shows another one draws itself again. So the agent never reads a drawing the person is not looking at.
- `wireframer.problems({})` reads the open tab without drawing it again: `onTab` is what the person sees now (`problems`, and `current: false` while the tab has not fetched the newest drawing yet), `problems` is the current drawing. Call it before saying a design is fine.
- The Canvas block says it by itself: `… — 1 problem ON THE TAB: board postgres: ctx.fns.x.y does not exist`. Do not wait for the person to report a red board.
- A drawing is stale when its sources, the widget library, a kit, or a function a board called changed — including a function the server registered after the board was saved.

**Editing.** Change the smallest source that fits: a row → the board's data; layout → the board function; something every board of the design shares → a file in its `parts/` or its `design.css`; a widget of the library only when the change should apply everywhere. Keep IDs. An open tab follows its folder and the widget library: saving a board, a part, `design.css`, `studio.json` — or a widget under `src/w` — draws the tab again by itself, camera and selection stay, and the boards that changed are outlined for a moment. So after an edit you do not have to refresh for the person's sake — call `wireframer.refresh({ itemId })` (with the `tab` of the `<design-target>` you are answering; `wireframer.refresh({})` is the active Wireframer tab) to get the report: every board with its widget count plus `problems` — a board that is missing or failed to render (shown as an error card in its place, the rest of the design stays), a duplicate widget id, an id that cannot be selected, a board without its root, trouble with `parts/` or `design.css`. Fix what it reports. `wireframer.focus({ board, itemId })` or `({ widget, itemId })` moves the person's view to a place and selects it — use it to show what you changed or what you are asking about. Report briefly with the design folder and the board source.

**A version 1 design** (`"version": 1`, `namespace`, boards under `src/<namespace>/`, a `package.json`) is refused with a message. To convert: move each board to `boards/<id>.ts` with the `(ctx, d)` signature and `d.board(...)`, shared functions to `parts/`, the `css` string to `design.css`, list the board names in `studio.json` version 2, delete `package.json` and the folder's link in USER_PLUGINS.
