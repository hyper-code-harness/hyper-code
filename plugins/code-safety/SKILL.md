---
name: code-safety
description: Run offline Wingbox quality gates, inspect blast radius and callers, and validate candidate edits before writing files.
---

# Code Safety

Integrates the local [Wingbox](https://wingbox.dev) CLI with Hyper for deterministic static analysis, blast-radius inspection, and pre-write edit validation. Developed by [Aileron Technologies](https://aileron-tech.com).

## Prerequisites

- A local `wingbox` executable on `PATH` ([Wingbox](https://wingbox.dev)), a custom command in setting `codeSafety.wingboxBin` (`CODE_SAFETY_WINGBOX_BIN`), or an active Python virtual environment (`VIRTUAL_ENV`) with `wingbox` installed.
- A built code graph at `<workspace>/.wingbox/index.sexp` (`wingbox build <workspace>`) for graph-backed gate, impact, and caller queries.
- Optional `<workspace>/.wingbox/config.yaml` with `dispatch_roots: ["ctx.fns"]` for context-dispatched call graphs (such as Hyper `ctx.fns.*` procedures).

## Workflows

1. **Check integration readiness** with `codeSafety.status({})` to verify the resolved Wingbox binary, version, workspace path, `.wingbox/config.yaml`, `.wingbox/index.sexp`, and latest cached gate summary.
2. **Run quality gates** with `codeSafety.gate({ workspace?, checks?, failOn?, base?, includeQuality?, includeDead? })`. Results are normalized from Wingbox JSON and cached in `ctx.state.codeSafety.lastGate` for UI badges and widgets.
3. **Inspect blast radius and callers** before changing a file or symbol with `codeSafety.impact({ target, workspace?, depth? })`. Supports configured `codeSafety.dispatchRoots` prefixes (default `ctx.fns`).
4. **Validate candidate edits before writing** with `codeSafety.checkEdit({ path, content, workspace? })`. Runs workspace containment verification, `Bun.Transpiler` syntax checking for JS/JSX/TS/TSX, Hyper `code.rules` when available, and Wingbox gate checks when a workspace graph exists.
5. **Track and investigate findings** with `codeSafety.createIssue(...)` (deduplicated Hyper Issues) and `codeSafety.investigate(...)` (launches a workspace-scoped Hyper agent with a concrete remediation prompt).
6. **Toggle write guarding** with `codeSafety.toggleGuard({ enabled? })` (`codeSafety.guardWrites`, default `false`), controlling pre-write checks and `agent.promptAugment` guidance.
7. **Inspect and build the 3D Surfaces & Layers Map** on `/codeSafety?view=map` (served offline from `<workspace>/.wingbox/map.html` via `GET /codeSafety/map?workspace=...` and built/refreshed on demand via `POST /codeSafety/map` or `codeSafety.buildMap({ workspace? })`).
   The embedded frame loads `/codeSafety/map?workspace=...&theme=auto&embed=1` (compact Wingbox UI) and follows Hyper's light/dark theme live through `postMessage({ type: "wingbox:theme", theme })` without reloading; "Open fullscreen" omits `embed=1` for the full UI.

## Safety Boundaries

- **Read-only analysis:** Gate, status, impact, and edit-check calls inspect the workspace without mutating source files or git state; `codeSafety.buildMap` (`POST /codeSafety/map`) runs `wingbox build` only on explicit request to update `.wingbox/` artifacts (`index.sexp`, `map.html`).
- **No network calls:** Wingbox runs strictly offline against local files and graphs.
- **Workspace allowlist & containment:** HTTP routes (`/codeSafety`, `/codeSafety/map`, `/codeSafety/run`, `/codeSafety/impact`) validate `workspace` against registered Hyper workspaces via `validateWorkspace`, `GET /codeSafety/map` verifies `.wingbox/map.html` stays inside `<workspace>/.wingbox/`, and `codeSafety.checkEdit` rejects paths that escape the workspace root.
- **Graceful degradation:** Missing binaries or missing `.wingbox/index.sexp` graphs return structured error/unavailable results instead of crashing Hyper routes or widgets.
- **Cached UI reads:** UI surfaces read `ctx.state.codeSafety.lastGate` and never spawn Wingbox during passive page or chat renders.
