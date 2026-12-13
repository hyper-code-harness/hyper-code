/**
 * Puts pieces of diagramer.draw into a grid of large square cells: named rows and columns, each piece in its cell
 *
 * Use for any diagram with two meaning axes — ranks × columns (what depends on what × which module), swimlanes × steps
 * (who × when), stages × branches of a pipeline, a 12-column dashboard. Every size is whole cells (`cell` grid steps,
 * 6 = 48 px): a column is as many cells wide as its widest piece needs, a row as many cells tall, and the gutters
 * between them are whole cells too, so the picture stays big and square. Chips and drums stretch to fill their cell
 * area (`stretch`), a piece may span several rows or columns, rows and columns get labels and pale bands. The result
 * is one piece: compose it with box/col/row, link its pieces with diagramer.draw.link, and draw it with
 * diagramer.draw.render({ grid: cell }) to see the cell lines.
 * @param opts.cells Pieces and where they go: row and column by label or 0-based index, optional spans.
 * @param opts.rows Row labels, top to bottom; written left of the rows. Rows used only by index need no label. @default []
 * @param opts.cols Column labels, left to right; written above the columns. @default []
 * @param opts.cell Size of one cell in grid steps (1 step = 8 px). @default 6 @minimum 2 @maximum 20
 * @param opts.gutter Space between columns and between rows, in cells. @default 1 @minimum 0 @maximum 4
 * @param opts.stretch Chips and drums take the full width of their columns (and the cell height minus a small inset), so a column reads as one lane of equal blocks. @default true
 * @param opts.bands Pale stripes behind the columns, the rows, both or none. @default "cols" when columns have labels, else "rows" when rows have labels, else "none"
 * @param opts.tone Tone of the bands. @default "blue"
 * @param opts.id Selection name; a matrix without id is not selectable as a whole.
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Pieces and where they go: row and column by label or 0-based index, optional spans. */
        cells: Array<{
            /** The piece, e.g. from diagramer.draw.chip. */
            piece: types.diagramer.draw.Piece;
            /** Row label (from `rows`) or 0-based index. */
            row: string | number;
            /** Column label (from `cols`) or 0-based index. */
            col: string | number;
            /** Rows it covers. @default 1 */
            rowSpan?: number;
            /** Columns it covers. @default 1 */
            colSpan?: number;
        }>;
        /** Row labels, top to bottom; written left of the rows. @default [] */
        rows?: string[];
        /** Column labels, left to right; written above the columns. @default [] */
        cols?: string[];
        /** Size of one cell in grid steps (1 step = 8 px). @default 6 @minimum 2 @maximum 20 */
        cell?: number;
        /** Space between columns and between rows, in cells. @default 1 @minimum 0 @maximum 4 */
        gutter?: number;
        /** Chips and drums grow to fill their whole cell area. @default true */
        stretch?: boolean;
        /** Pale stripes behind the columns, the rows, both or none. */
        bands?: "cols" | "rows" | "both" | "none";
        /** Tone of the bands. @default "blue" */
        tone?: types.diagramer.sketch.Tone;
        /** Selection name; a matrix without id is not selectable as a whole. */
        id?: string;
    },
): types.diagramer.draw.Piece {
    type P = types.diagramer.draw.Piece;
    const C = Math.max(2, Math.min(20, Math.round(opts.cell ?? 6))), gut = Math.max(0, Math.min(4, Math.round(opts.gutter ?? 1)));
    const rowNames = opts.rows ?? [], colNames = opts.cols ?? [];
    const index = (v: string | number, names: string[], what: string) => {
        if (typeof v === "number") { if (!Number.isInteger(v) || v < 0) throw new Error(`diagramer.draw.matrix: ${what} index must be a whole number ≥ 0, got ${v}`); return v; }
        const i = names.indexOf(v);
        if (i < 0) throw new Error(`diagramer.draw.matrix: no ${what} named "${v}" (known: ${names.join(", ") || "none"})`);
        return i;
    };
    const items = opts.cells.map(c => {
        const r = index(c.row, rowNames, "row"), k = index(c.col, colNames, "column");
        return { piece: c.piece, r, k, rs: Math.max(1, Math.round(c.rowSpan ?? 1)), ks: Math.max(1, Math.round(c.colSpan ?? 1)) };
    });
    const nR = Math.max(rowNames.length, ...items.map(i => i.r + i.rs)), nK = Math.max(colNames.length, ...items.map(i => i.k + i.ks));
    if (!nR || !nK) return { kind: "group", w: 0, h: 0, font: 15, id: opts.id, children: [] };
    // Track sizes in cells: single-span pieces first, then spans that still do not fit get the missing cells on their last track.
    const colW = Array(nK).fill(1) as number[], rowH = Array(nR).fill(1) as number[];
    const cellsFor = (steps: number) => Math.max(1, Math.ceil(steps / C));
    for (const i of items) { if (i.ks === 1) colW[i.k] = Math.max(colW[i.k]!, cellsFor(i.piece.w)); if (i.rs === 1) rowH[i.r] = Math.max(rowH[i.r]!, cellsFor(i.piece.h)); }
    const span = (sizes: number[], a: number, n: number) => sizes.slice(a, a + n).reduce((s, v) => s + v, 0) + gut * (n - 1);
    for (const i of items) {
        if (i.ks > 1) { const miss = cellsFor(i.piece.w) - span(colW, i.k, i.ks); if (miss > 0) colW[i.k + i.ks - 1]! += miss; }
        if (i.rs > 1) { const miss = cellsFor(i.piece.h) - span(rowH, i.r, i.rs); if (miss > 0) rowH[i.r + i.rs - 1]! += miss; }
    }
    // Labels: a header row above the columns and a label column left of the rows, both whole cells.
    const head = colNames.map(t => ctx.fns.diagramer.draw.text({ text: t, bold: true, muted: false, font: 15, id: opts.id ? `${opts.id}.col.${t}` : undefined }));
    const side = rowNames.map(t => ctx.fns.diagramer.draw.text({ text: t, bold: true, font: 14, id: opts.id ? `${opts.id}.row.${t}` : undefined }));
    const top = head.length ? cellsFor(Math.max(...head.map(h => h.h)) + 1) * C : 0;
    const left = side.length ? cellsFor(Math.max(...side.map(h => h.w)) + 2) * C : 0;
    const xs: number[] = [], ys: number[] = [];
    colW.reduce((x, w, k) => { xs[k] = x; return x + (w + gut) * C; }, left);
    rowH.reduce((y, h, r) => { ys[r] = y; return y + (h + gut) * C; }, top);
    const W = xs[nK - 1]! + colW[nK - 1]! * C, H = ys[nR - 1]! + rowH[nR - 1]! * C;
    const children: NonNullable<P["children"]> = [];
    const bands = opts.bands ?? (colNames.length ? "cols" : rowNames.length ? "rows" : "none");
    const tone = opts.tone ?? "blue", half = Math.floor(C / 4);
    const band = (w: number, h: number): P => ({ kind: "band", w, h, font: 15, tone });
    if (bands === "cols" || bands === "both") colW.forEach((w, k) => children.push({ piece: band(w * C + 2 * half, H + half), x: xs[k]! - half, y: 0 }));
    if (bands === "rows" || bands === "both") rowH.forEach((h, r) => children.push({ piece: band(W - left + 2 * half + left, h * C + 2 * half), x: 0, y: ys[r]! - half }));
    head.forEach((t, k) => children.push({ piece: t, x: xs[k]! + Math.floor((colW[k]! * C - t.w) / 2), y: Math.floor((top - t.h) / 2) }));
    side.forEach((t, r) => children.push({ piece: { ...t, muted: true }, x: Math.floor(C / 4), y: ys[r]! + Math.floor((rowH[r]! * C - t.h) / 2) }));
    // Pieces: stretched to their area minus an inset (chips, drums) or centred in it.
    const inset = Math.max(1, Math.floor(C / 6));
    for (const i of items) {
        const aw = span(colW, i.k, i.ks) * C, ah = span(rowH, i.r, i.rs) * C, p = i.piece;
        if ((opts.stretch ?? true) && (p.kind === "chip" || p.kind === "drum")) { p.w = Math.max(p.w, aw); p.h = Math.max(p.h, ah - 2 * inset); }
        children.push({ piece: p, x: xs[i.k]! + Math.floor((aw - p.w) / 2), y: ys[i.r]! + Math.floor((ah - p.h) / 2) });
    }
    return { kind: "group", w: W, h: H, font: 15, id: opts.id, cell: C, children };
}
