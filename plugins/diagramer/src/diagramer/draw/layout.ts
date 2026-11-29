/**
 * Places a diagramer.draw tree: absolute boxes for every piece, then applies placement hints
 *
 * Use after composing and before wiring: wires are routed on the result, check and render read it. Hints from diagramer.draw.under/align move a piece with everything inside it; afterwards the diagram is shifted so nothing sticks out of the margin. The result is data: `layout.boxes.get(piece)` is `{ x, y, w, h }` in grid steps of 8 px, `layout.w`/`layout.h` the whole size.
 * @param opts.root Top piece.
 * @param opts.hints Placement hints, applied in order. @default []
 * @param opts.margin Space around the diagram in grid steps (1 step = 8 px). @default 2 @minimum 0
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Top piece. */
        root: types.diagramer.draw.Piece;
        /** Placement hints, applied in order. @default [] */
        hints?: types.diagramer.draw.Hint[];
        /** Space around the diagram in grid steps (1 step = 8 px). @default 2 @minimum 0 */
        margin?: number;
    },
): types.diagramer.draw.Placed {
    type P = types.diagramer.draw.Piece;
    const m = opts.margin ?? 2;
    const boxes = new Map<P, types.diagramer.draw.Rect>(), parent = new Map<P, P>(), order: P[] = [];
    const place = (p: P, x: number, y: number) => {
        if (boxes.has(p)) throw new Error(`diagramer.draw: the same piece is used twice (${p.label ?? p.kind}) — make a new one`);
        boxes.set(p, { x, y, w: p.w, h: p.h }); order.push(p);
        for (const c of p.children ?? []) { parent.set(c.piece, p); place(c.piece, x + c.x, y + c.y); }
    };
    place(opts.root, m, m);
    const shift = (p: P, dx: number, dy: number) => { const b = boxes.get(p)!; b.x += dx; b.y += dy; for (const c of p.children ?? []) shift(c.piece, dx, dy); };
    const need = (p: P, what: string) => { const b = boxes.get(p); if (!b) throw new Error(`diagramer.draw.layout: a ${what} hint names a piece that is not in the diagram (${p.label ?? p.kind})`); return b; };
    for (const h of opts.hints ?? []) {
        if (h.kind === "under") { const a = need(h.anchor, "under"), b = need(h.piece, "under"); shift(h.piece, Math.round(a.x + a.w / 2 - (b.x + b.w / 2)), 0); }
        else { const [first, ...rest] = h.pieces; if (!first) continue; const a = need(first, "align");
            for (const p of rest) { const b = need(p, "align"); h.axis === "x" ? shift(p, Math.round(a.x + a.w / 2 - (b.x + b.w / 2)), 0) : shift(p, 0, Math.round(a.y + a.h / 2 - (b.y + b.h / 2))); } }
    }
    // Grow the containers so a moved piece stays inside its frame, then make room at the margin.
    const grow = (p: P) => {
        for (const c of p.children ?? []) grow(c.piece);
        if (!p.children?.length) return;
        const b = boxes.get(p)!, pad = p.kind === "box" ? p.pad ?? 2 : 0;
        for (const c of p.children) { const k = boxes.get(c.piece)!;
            if (k.x - pad < b.x) { b.w += b.x - (k.x - pad); b.x = k.x - pad; }
            if (k.x + k.w + pad > b.x + b.w) b.w = k.x + k.w + pad - b.x;
            if (k.y + k.h + pad > b.y + b.h) b.h = k.y + k.h + pad - b.y; }
    };
    grow(opts.root);
    const all = [...boxes.values()];
    const minX = Math.min(...all.map(b => b.x)), minY = Math.min(...all.map(b => b.y));
    if (minX < m || minY < m) shift(opts.root, Math.max(0, m - minX), Math.max(0, m - minY));
    return { root: opts.root, boxes, parent, order, w: Math.ceil(Math.max(...all.map(b => b.x + b.w)) + m), h: Math.ceil(Math.max(...all.map(b => b.y + b.h)) + m) };
}
