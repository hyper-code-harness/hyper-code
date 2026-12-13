/**
 * Routes one arrow of diagramer.draw between two laid-out pieces
 *
 * Ends are the piece objects (variables), optionally with a side: `{ piece, side: "s", at: 0.3 }`. Without sides the arrow leaves the facing sides: one above the other → bottom to top, straight down when they overlap horizontally, else down–across–down through the gap; side by side → right to left, straight when they overlap vertically. `route` forces a shape: "-" straight, "|-" down then across, "-|" across then down, "|-|" and "-|-" with a turn in the middle.
 * @param opts.layout Result of diagramer.draw.layout.
 * @param opts.from Start piece or end.
 * @param opts.to Target piece or end.
 * @param opts.route Shape of the path; omitted = chosen from the positions.
 * @param opts.label Text next to the longest segment; diagramer.draw.check reports one that does not fit.
 * @param opts.dashed Dashed line. @default false
 * @param opts.both Arrow heads at both ends. @default false
 * @param opts.id Selection name; a labelled arrow is selectable by its label otherwise.
 * @param opts.widgetId Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection.
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Result of diagramer.draw.layout. */
        layout: types.diagramer.draw.Placed;
        /** Start piece or end. */
        from: types.diagramer.draw.End;
        /** Target piece or end. */
        to: types.diagramer.draw.End;
        /** Shape of the path; omitted = chosen from the positions. */
        route?: "-" | "|-" | "-|" | "|-|" | "-|-";
        /** Text next to the longest segment; diagramer.draw.check reports one that does not fit. */
        label?: string;
        /** Dashed line. @default false */
        dashed?: boolean;
        /** Arrow heads at both ends. @default false */
        both?: boolean;
        /** Selection name; a labelled arrow is selectable by its label otherwise. */
        id?: string;
        /** Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection. */
        widgetId?: string;
    },
): types.diagramer.draw.Wire {
    type B = types.diagramer.draw.Rect;
    const pieceOf = (e: types.diagramer.draw.End) => ("piece" in e && !("kind" in e) ? e.piece : e) as types.diagramer.draw.Piece;
    const boxOf = (e: types.diagramer.draw.End) => {
        const p = pieceOf(e), b = opts.layout.boxes.get(p);
        if (!b) throw new Error(`diagramer.draw.link: a wire names a piece that is not in the diagram (${p.label ?? p.kind})`);
        return b;
    };
    const A = boxOf(opts.from), Bx = boxOf(opts.to);
    // Inside a matrix a point along a side lands on a cell edge or a cell centre, so wires follow the cell grid.
    const gridOf = (e: types.diagramer.draw.End) => {
        for (let p: types.diagramer.draw.Piece | undefined = pieceOf(e); p; p = opts.layout.parent.get(p))
            if (p.cell) { const o = opts.layout.boxes.get(p)!; return { step: p.cell / 2, ox: o.x, oy: o.y }; }
        return { step: 0.5, ox: 0, oy: 0 };
    };
    const G = gridOf(opts.from);
    const snapIn = (v: number, o: number, lo: number, hi: number) => {
        const s = o + Math.round((v - o) / G.step) * G.step;
        return s > lo && s < hi ? s : Math.round(v * 2) / 2;
    };
    const snapX = (v: number, b: B) => snapIn(v, G.ox, b.x, b.x + b.w), snapY = (v: number, b: B) => snapIn(v, G.oy, b.y, b.y + b.h);
    const pt = (b: B, side: string, at = 0.5, dx = 0, dy = 0): [number, number] =>
        [(side === "w" ? b.x : side === "e" ? b.x + b.w : snapX(b.x + b.w * at, b)) + dx, (side === "n" ? b.y : side === "s" ? b.y + b.h : snapY(b.y + b.h * at, b)) + dy];
    const explicit = (e: types.diagramer.draw.End) => ("side" in e && !("kind" in e) ? e : null);
    const ea = explicit(opts.from), eb = explicit(opts.to);
    const below = Bx.y >= A.y + A.h, above = Bx.y + Bx.h <= A.y, right = Bx.x >= A.x + A.w;
    const vertical = ea ? "ns".includes(ea.side) : eb ? "ns".includes(eb.side) : below || above;
    // Shared span on the cross axis: a straight line through its middle when there is one.
    const ox0 = Math.max(A.x, Bx.x), ox1 = Math.min(A.x + A.w, Bx.x + Bx.w), oy0 = Math.max(A.y, Bx.y), oy1 = Math.min(A.y + A.h, Bx.y + Bx.h);
    let p: [number, number], q: [number, number];
    if (ea) p = pt(A, ea.side, ea.at, ea.dx, ea.dy);
    else if (vertical) p = eb == null && ox1 - ox0 >= 1 && !opts.route ? [snapIn((ox0 + ox1) / 2, G.ox, ox0, ox1), below ? A.y + A.h : A.y] : pt(A, below ? "s" : "n");
    else p = eb == null && oy1 - oy0 >= 1 && !opts.route ? [right ? A.x + A.w : A.x, snapIn((oy0 + oy1) / 2, G.oy, oy0, oy1)] : pt(A, right ? "e" : "w");
    if (eb) q = pt(Bx, eb.side, eb.at, eb.dx, eb.dy);
    else if (vertical) q = ea == null && ox1 - ox0 >= 1 && !opts.route ? [p[0], below ? Bx.y : Bx.y + Bx.h] : pt(Bx, below ? "n" : "s");
    else q = ea == null && oy1 - oy0 >= 1 && !opts.route ? [right ? Bx.x : Bx.x + Bx.w, p[1]] : pt(Bx, right ? "w" : "e");
    // One end pinned, the other free: the free end lines up with the pinned one when the box allows, so the wire stays straight.
    if (!opts.route && vertical && (ea == null) !== (eb == null)) {
        if (ea && q[0] !== p[0] && p[0] > Bx.x && p[0] < Bx.x + Bx.w) q = [p[0], q[1]];
        if (eb && p[0] !== q[0] && q[0] > A.x && q[0] < A.x + A.w) p = [q[0], p[1]];
    }
    if (!opts.route && !vertical && (ea == null) !== (eb == null)) {
        if (ea && q[1] !== p[1] && p[1] > Bx.y && p[1] < Bx.y + Bx.h) q = [q[0], p[1]];
        if (eb && p[1] !== q[1] && q[1] > A.y && q[1] < A.y + A.h) p = [p[0], q[1]];
    }
    const route = opts.route ?? (p[0] === q[0] || p[1] === q[1] ? "-" : vertical ? "|-|" : "-|-");
    const pts: Array<[number, number]> = [p];
    if (route === "|-") pts.push([p[0], q[1]]);
    else if (route === "-|") pts.push([q[0], p[1]]);
    else if (route === "|-|") { const my = (p[1] + q[1]) / 2; pts.push([p[0], my], [q[0], my]); }
    else if (route === "-|-") { const mx = (p[0] + q[0]) / 2; pts.push([mx, p[1]], [mx, q[1]]); }
    pts.push(q);
    // The label goes on the longest segment, so a short first leg does not squeeze it against a box.
    let a = pts[0]!, b = pts[1]!;
    for (let i = 1; i < pts.length; i++) { const u = pts[i - 1]!, v = pts[i]!; if (Math.abs(v[0] - u[0]) + Math.abs(v[1] - u[1]) > Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]) + 0.01) { a = u; b = v; } }
    const labelAt: [number, number] | undefined = opts.label ? (a[0] === b[0] ? [a[0] + 0.75, (a[1] + b[1]) / 2 + 0.5] : [(a[0] + b[0]) / 2, a[1] - 0.75]) : undefined;
    const labelAnchor = opts.label && a[0] !== b[0] ? "middle" as const : undefined;
    return { segs: [{ pts, arrow: true }], from: pieceOf(opts.from), to: [pieceOf(opts.to)], label: opts.label, labelAt, labelAnchor, dashed: opts.dashed, both: opts.both, id: opts.id, widgetId: opts.widgetId };
}
