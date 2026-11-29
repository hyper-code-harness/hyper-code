import { join } from "node:path";
import { readFileSync } from "node:fs";

/**
 * Renders the standalone, read-only page of one mind map: pannable, zoomable, collapsible, with branch articles in a side panel
 *
 * Used by GET /mindmapper/map?path=… inside the mindmapper.map canvas tab. The page draws the tree with curved
 * coloured branches on both sides of the centre and folds a branch on click with animation; fold state is kept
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
  <button data-act="unfold" title="Развернуть всё">⊞</button>
  <button data-act="fold" title="Свернуть до первого уровня">⊟</button>
  <button data-act="theme" title="Тема">◐</button>
  <span id="status"></span>
</div>
<div id="help">клик — свернуть · двойной клик / Enter — статья · стрелки — ходить · 0 — всё · колесо — зум</div>
<script>window.MM = ${json({ path: opts.path, root: opts.root, version: opts.version })};</script>
<script>${client}</script>
</body></html>`;
}
