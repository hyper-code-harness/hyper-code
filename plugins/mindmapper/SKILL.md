---
name: mindmapper
description: "Collapsible read-only mind maps on the canvas from .mindmap.ts files kept with the docs: each map is code returning m.map(centre, [m.b(text, children, { fold, doc })]); branches open their .md/.html article in a side panel."
---

# Mindmapper

A map is a `.mindmap.ts` file anywhere in the project next to the docs it belongs to (e.g. `docs/hyper.mindmap.ts`),
committed and pushed with them. It is not a runtime function: it is imported anonymously when opened.

**A map is executed when it is opened** (with full `ctx`). Before opening a map you did not write — pulled from git, sent by someone, found in another project — read its `.mindmap.ts` first, like any other code you are about to run. A plain map is only `m.map` / `m.b` calls with string literals; anything else (imports, `ctx.fns` calls, `fetch`, `Bun.*`, file or shell access) deserves a careful look before opening.

```ts
export default function (ctx: Context, m: types.mindmapper.Scope) {
    return m.map("Hyper", [
        m.b("Агенты", [m.b("delegate"), m.b("team")], { doc: "agent-handbook.md" }),
        m.b("Данные", [m.b("Postgres")], { fold: true, doc: "architecture.md#database" }),
    ]);
}
```

- Open: `canvas.show({ kind: "mindmapper.map", args: { path: "docs/hyper.mindmap.ts" } })`. The tab follows the file.
- Read: `mindmapper.load({ path })` → `{ root, version, error? }`; `version` is the sha-256 of the file.
- Write a plain tree: `mindmapper.write({ path, root, baseVersion })` — refused if the file changed since `baseVersion`
  (omit it only to create a new file); atomic. Saving is not committing: commit and push with the docs.
- Computed maps (loops, data, other `ctx.fns`) are fine: write the file by hand.
- Articles: `doc` is a `.md`/`.html` path relative to the map, optional `#heading`. Paths must stay inside the project,
  never through hidden files or `src/`/`node_modules`. `mindmapper.doc({ map, doc })` returns the text and the safe html:
  Markdown is rendered without fence renderers and all html is sanitized, so an article never runs code.
- Find maps: `mindmapper.list({})` → `[{ path, bytes, mtime }]` (does not run them).
- On the canvas the map is read-only: click selects, the dot or Space folds (Shift — the whole subtree), `1`–`3`/`∞`
  in the bar (or keys 1–9) show that many levels, `⤵` toggles one-level unfolding; fold state stays in the browser.
  `/` searches branches (hits ringed, folded parents open, Enter/Shift+Enter walk them). The article icon, a double
  click or Enter opens the article in a popup over the page: `‹ ›` or ←/→ step through articles in map order, links
  to other .md/.html open in the same popup, relative images are served from the project
  (`/mindmapper/asset`), a missing .md offers "Создать" (writes `# <branch>`). Esc or a click outside closes.
- Addresses: the page keeps `#node=<texts from the centre, " / ">&doc=1` in its URL; 🔗 copies a link to the
  selected branch. The canvas tab gets the same as its state (`node`, `doc`), so the agent sees what is selected.
  Every branch has `data-widget-id="<map>.b<path>"`.

## Design: maps as documents (proposed, under review)

Status: implemented with the decision at the end (maps stay code; the canvas became read-only, so there is no canvas save).

### Why

A mind map is content, not platform code. Today maps live in one directory (`mindmapper.root`, default
`mindmaps/` in the repo) and are addressed by bare name. They should behave like Markdown: live anywhere next to
the docs they belong to (`docs/`, a plugin, project memory), be committed and pushed with them, have versions, and
link to longer articles.

### 1. Address by path, not by name

- A map is any file ending in `.mindmap.ts`, addressed as `{ path }` (relative to the workspace/project root, or
  absolute), optionally `{ path, host }` later. `{ name }` stays as a shortcut that resolves inside `mindmapper.root`.
- Canvas: `canvas.show({ kind: "mindmapper.map", args: { path: "docs/hyper.mindmap.ts" } })`; page route
  `GET /mindmapper/map?path=…`, save `POST /mindmapper/map?path=…`.
- Allowed roots: the project root and `~/.hyper/memory/**` levels the agent can see. Paths outside are refused;
  `..` and symlink escapes are resolved and checked (realpath must stay inside an allowed root).
- `mindmaps/hyper.mindmap.ts` moves to `docs/hyper.mindmap.ts`.

### 2. Maps are not functions

- `.mindmap.ts` is not picked up by the procs scanner (already true: it is not under `src/`), not by `code.index`,
  genTypes or `code.quality`. The name suffix is the marker; docs folders are never scanned as code.
- The file keeps its TS shape — `export default function (ctx, m) { return m.map(…) }` — so it type-checks in an
  editor and reads like an outline.

### 3. Two ways to load: data or code ("anonymous" load)

- **Plain map** — the file is exactly what `mindmapper.format` would write (only `m.map` / `m.b` calls with string
  literals and `{ fold, doc }` options). It is **parsed as data**, never executed: a small parser over the
  TypeScript AST (Bun.Transpiler/TS compiler API) accepts only that grammar. This is the case for everything
  edited on the canvas and for maps that arrive through `git pull` from other people. `editable: true`.
- **Computed map** — anything else (loops, data, `ctx.fns` calls). Loaded anonymously: transpiled with
  `Bun.Transpiler` and imported from a `data:`/temp module URL keyed by content hash (no stale import cache,
  no registry entry), then called as `default(ctx, m)`. Executed **only from trusted roots** (this repo's working
  tree and the agent's own memory levels); elsewhere it is shown as an error card "computed map from an untrusted
  location". Read-only on the canvas (`editable: false`).
- Open question for review: should computed maps run at all for pushed docs, or only as an explicit opt-in
  (e.g. a header comment `// mindmap: computed`), given that a pull would otherwise run another person's code on
  open?

### 4. Versions (behave like .md)

- Each load returns `version`: the sha-256 of the file bytes (not mtime — mtime changes on checkout and
  collides across machines). Maps in memory also carry the memory row `version`.
- Save is optimistic: `POST` sends `{ root, baseVersion }`; the server re-reads the file and writes only when its
  hash still equals `baseVersion`, otherwise `409 { version, root }` and the page says "файл изменился —
  перезагрузить / перезаписать". `mindmapper.write` accepts an optional `baseVersion` with the same rule.
- History is git for repo files (`git log -- <path>`), the memory index for memory files. The page can show the
  last commit of the file (author, date) in the status bar; no separate history store.
- Live reload stays polling `?raw=1`, but compares hashes.

### 5. Node articles (description popup)

- A branch may carry a document: `m.b("Очередь", [...], { doc: "queue.md" })`. `Node` gets `doc?: string`.
- `doc` is a path relative to the map file (`queue.md`, `notes/queue.html`, `../architecture.md#queue`) or an
  inline Markdown string marked as such (`{ note: "…markdown…" }`) for short texts. Same path rules as maps
  (must stay inside allowed roots).
- On the map: a branch with an article shows a small 📄 icon after its text; clicking the icon (not the branch)
  opens a popup over the map. `Enter` on a selected branch with a doc, or `i`, opens it too; `Esc` closes.
- Popup content comes from `GET /mindmapper/doc?map=…&doc=…`: `.md` rendered server-side with
  `markdown.render`; `.html` sanitized (`agent.sanitizeHtmlBody`), no scripts. A link to open the source file in a
  canvas tab (`{ path }`) and, for a missing file, "создать статью" which creates an empty `.md` next to the map.
- Canvas editing: a context action "привязать статью" sets `doc` on the branch (writes the map through format).
- The agent: `mindmapper.load` returns `doc` on nodes; `mindmapper.doc({ path, node })` reads the article text;
  creating articles is ordinary file writing.

### 6. API after the change

- `mindmapper.load({ path } | { name })` → `{ path, exists, root, editable, computed, version, error? }`
- `mindmapper.write({ path | name, root, baseVersion? })` → `{ path, version, branches, canvas }` (409-like error
  on conflict)
- `mindmapper.parse({ source })` → `Node` or null (pure, the data loader)
- `mindmapper.doc({ path, doc })` → `{ path, format: "md" | "html", html, text }`
- `mindmapper.file` resolves `{ path | name }` and enforces roots.

### Review outcome (Fable 5.2 + Astra 6.2) — revisions to make before building

Both reviewers: direction right, not ready to build. Agreed blockers:

1. **Never execute map code on open/poll/save.** "Trusted root" is where `git pull` lands, so a pulled computed map
   is RCE on a GET. Maps by path are **data only**. Computed maps become ordinary functions returning a `Node`
   (they live where code lives); at most an explicit opt-in setting + per-hash approval.
2. **Format = plain data**, not TS: `.mindmap.json` (Astra) or `.mindmap.md` nested list with links as articles
   (Fable — renders on GitHub, line diffs/merges). Existing TS maps are converted once by an AST parser, never run.
3. **Articles must be passive.** `markdown.render` runs fences (svg tsx / vega-lite eval are on here) before any
   sanitizing and passes raw `<script>`; render with eval fences off and sanitize both .md and .html output.
4. **Paths:** `doc=../.env` would be readable. Only `.md`/`.html`, no dotfiles, realpath (incl. symlinks and parent
   dir of new files) inside allowed roots; per-user check for memory levels; memory writes go via memory.write.
5. **One write path** for canvas and RPC: required `baseVersion` (null = create), lock per path, temp file + rename;
   on 409 keep the draft; git conflict markers → error card, saving blocked.

Should-fix: fold clicks must not rewrite the file (view state in canvas.setState/localStorage); `doc` survives
client `plain()`, POST validator and `format` (incl. leaves); keep Enter = sibling, article via the icon +
Cmd/Ctrl+Enter, side panel rather than modal, Esc returns focus; live reload via hyperLive/ETag, not hashing every
1.5 s; keep `?path` across requests, one save in flight; scanner must skip `*.mindmap.*` under scanned roots;
decide relative images in articles. Nits: drop `{ name }`/`mindmapper.root` (untracked, nothing to keep
compatible); one `doc` API shape; Lucide icon instead of 📄.

### Decision (Nikolai): maps stay code

Maps remain `.mindmap.ts` code, executed on load; the "data only" format change from the review is rejected.
A map is trusted like any other code in the repo — pulling someone's map is pulling their code, so read the code of a map you did not write before opening it. Still in scope from
the review: address by path, hash versions with required `baseVersion` and atomic save, fold clicks not rewriting
the file, `doc` kept through canvas save, passive rendering of articles (no eval fences, sanitized md/html),
path checks for articles (.md/.html only, no dotfiles, realpath inside the project/memory roots).
