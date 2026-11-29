/**
 * Routes one-to-many arrows of diagramer.draw: a trunk from one piece, a bus across, a drop into each target
 *
 * Use when one layer feeds several pieces below (or above) it: VFS into each file system, a backend into each memory area. The bus runs through the middle of the gap between the source and the nearest target; each drop lands on the top (bottom) of its target, under the source when they overlap.
 * @param opts.layout Result of diagramer.draw.layout.
 * @param opts.from Source piece.
 * @param opts.to Target pieces, all below or all above the source.
 * @param opts.label Text next to the trunk.
 * @param opts.dashed Dashed line. @default false
 * @param opts.id Selection name; a labelled fan is selectable by its label otherwise.
 * @param opts.widgetId Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection.
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Result of diagramer.draw.layout. */
        layout: types.diagramer.draw.Placed;
        /** Source piece. */
        from: types.diagramer.draw.Piece;
        /** Target pieces, all below or all above the source. */
        to: types.diagramer.draw.Piece[];
        /** Text next to the trunk. */
        label?: string;
        /** Dashed line. @default false */
        dashed?: boolean;
        /** Selection name; a labelled fan is selectable by its label otherwise. */
        id?: string;
        /** Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection. */
        widgetId?: string;
    },
): types.diagramer.draw.Wire {
    const box = (p: types.diagramer.draw.Piece) => {
        const b = opts.layout.boxes.get(p);
        if (!b) throw new Error(`diagramer.draw.fan: a wire names a piece that is not in the diagram (${p.label ?? p.kind})`);
        return b;
    };
    const A = box(opts.from), T = opts.to.map(box);
    const down = T.every(b => b.y >= A.y + A.h);
    const sy = down ? A.y + A.h : A.y;
    const near = down ? Math.min(...T.map(b => b.y)) : Math.max(...T.map(b => b.y + b.h));
    const bus = Math.round((sy + near) / 2);
    const xs = T.map(b => { const o0 = Math.max(A.x, b.x), o1 = Math.min(A.x + A.w, b.x + b.w); return b.x + b.w / 2 >= A.x && b.x + b.w / 2 <= A.x + A.w ? b.x + b.w / 2 : o1 - o0 >= 1 ? (o0 + o1) / 2 : b.x + b.w / 2; });
    const sx = Math.min(Math.max(A.x + A.w / 2, Math.min(...xs)), Math.max(...xs)) === A.x + A.w / 2 ? A.x + A.w / 2 : Math.min(Math.max((Math.min(...xs) + Math.max(...xs)) / 2, A.x + 1), A.x + A.w - 1);
    const segs: types.diagramer.draw.Wire["segs"] = [
        { pts: [[sx, sy], [sx, bus]], arrow: false },
        { pts: [[Math.min(sx, ...xs), bus], [Math.max(sx, ...xs), bus]], arrow: false },
        ...T.map((b, i) => ({ pts: [[xs[i]!, bus], [xs[i]!, down ? b.y : b.y + b.h]] as Array<[number, number]>, arrow: true })),
    ];
    return { segs, from: opts.from, to: opts.to, label: opts.label, labelAt: opts.label ? [sx + 0.75, (sy + bus) / 2 + 0.5] : undefined, dashed: opts.dashed, id: opts.id, widgetId: opts.widgetId };
}
