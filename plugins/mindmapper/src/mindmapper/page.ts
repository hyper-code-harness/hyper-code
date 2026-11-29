import { join } from "node:path";
import { readFileSync } from "node:fs";

/**
 * Renders the standalone, read-only page of one mind map: pannable, zoomable, collapsible, with branch articles in a side panel
 *
 * Used by GET /mindmapper/map?path=… inside the mindmapper.map canvas tab. The page draws the tree with curved
 * coloured branches on both sides of the centre and folds a branch on click with animation (one level at a time by default, the whole subtree with Shift), shows the map down to 1–3 levels or fully from the toolbar; fold state is kept
 * in the browser (localStorage per map), never written to the file. A branch with a `doc` shows an article icon;
 * the icon, a double click or Enter opens the article (GET /mindmapper/doc) in a popup over almost the whole page; Esc or a click outside closes it.
 * The page polls the file version and redraws when it changes. Every branch carries `data-widget-id`.
 * @param opts.path Map file relative to the project root.
 * @param opts.root Current tree.
 * @param opts.version Content version (sha-256) of the file; empty for a missing file.
 */
export default function (_ctx: Context, _session: Session | null, opts: {
    /** Map file relative to the project root. */
    path: string;
    /** Current tree. */
    root: types.mindmapper.Node;
    /** Content version (sha-256) of the file; empty for a missing file. */
    version: string;
}): string {
    const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
    const client = readFileSync(join(import.meta.dir, "../../assets/client.js"), "utf8");
    const css = readFileSync(join(import.meta.dir, "../../assets/map.css"), "utf8");
    return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${Bun.escapeHTML(opts.root.text || opts.path)} · Mind map</title>
<style>${css}</style>
</head><body>
<div id="stage"><svg id="links"></svg><div id="nodes"></div></div>
<aside id="doc" hidden><header><span id="doc-title"></span><button data-act="close" title="Закрыть (Esc)">✕</button></header><div id="doc-body"></div></aside>
<div id="bar">
  <button data-act="fit" title="Показать всё (0)">⤢</button>
  <span class="sep"></span>
  <button data-act="level" data-level="1" title="Только первый уровень (1)">1</button>
  <button data-act="level" data-level="2" title="Два уровня (2)">2</button>
  <button data-act="level" data-level="3" title="Три уровня (3)">3</button>
  <button data-act="level" data-level="0" title="Развернуть всё">∞</button>
  <span class="sep"></span>
  <button data-act="step" title="Раскрывать по одному уровню">⤵</button>
  <button data-act="theme" title="Тема">◐</button>
  <span id="status"></span>
</div>
<div id="help">кружок — свернуть (Shift — всю ветку) · 1–3 — уровни · двойной клик / Enter — статья · 0 — всё · колесо — зум</div>
<script>window.MM = ${json({ path: opts.path, root: opts.root, version: opts.version })};</script>
<script>${client}</script>
</body></html>`;
}
