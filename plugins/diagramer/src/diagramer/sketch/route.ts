/**
 * Finds the path of one arrow between two placed pieces of a sketch diagram
 *
 * Use through diagramer.sketch.render; call it directly to test arrow geometry. Straight down/up when the pieces overlap horizontally, straight across when they overlap vertically, otherwise one bend. A vertical arrow steps aside from the zone titles it would cross; its label sits just past the start, in the gap between layers.
 * @param opts.from Placed start piece.
 * @param opts.to Placed end piece.
 * @param opts.at Where along the shared span the arrow runs, 0..1. @default 0.5 @minimum 0 @maximum 1
 * @param opts.labelled Whether to compute a label anchor. @default false
 * @param opts.avoid Rectangles a vertical arrow must not cross, e.g. zone titles. @default []
 * @param opts.small Label font size, px. @default 13 @minimum 8
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Placed start piece. */
        from: types.diagramer.sketch.Placed;
        /** Placed end piece. */
        to: types.diagramer.sketch.Placed;
        /** Where along the shared span the arrow runs, 0..1. @default 0.5 @minimum 0 @maximum 1 */
        at?: number;
        /** Whether to compute a label anchor. @default false */
        labelled?: boolean;
        /** Rectangles a vertical arrow must not cross, e.g. zone titles. @default [] */
        avoid?: { x1: number; x2: number; y1: number; y2: number }[];
        /** Label font size, px. @default 13 @minimum 8 */
        small?: number;
    },
): types.diagramer.sketch.Path {
    const p = opts.from, q = opts.to, at = opts.at ?? 0.5, small = opts.small ?? 13;
    const x1 = Math.max(p.x, q.x), x2 = Math.min(p.x + p.w, q.x + q.w), y1 = Math.max(p.y, q.y), y2 = Math.min(p.y + p.h, q.y + q.h);
    let points: [number, number][];
    if (x2 - x1 > 8) {
        let x = Math.round(x1 + (x2 - x1) * at);
        const top = Math.min(p.y + p.h, q.y + q.h), bottom = Math.max(p.y, q.y);
        for (const t of opts.avoid ?? []) if (x >= t.x1 && x <= t.x2 && t.y2 > top && t.y1 < bottom) x = t.x2 + 12 <= x2 - 4 ? t.x2 + 12 : Math.max(x1 + 4, t.x1 - 12);
        points = p.y < q.y ? [[x, p.y + p.h], [x, q.y]] : [[x, p.y], [x, q.y + q.h]];
    } else if (y2 - y1 > 8) {
        const y = Math.round(y1 + (y2 - y1) * at);
        points = p.x < q.x ? [[p.x + p.w, y], [q.x, y]] : [[p.x, y], [q.x + q.w, y]];
    } else {
        const sx = p.x + p.w / 2, sy = q.y > p.y ? p.y + p.h : p.y, ty = q.y + q.h / 2;
        points = [[sx, sy], [sx, ty], [q.x > sx ? q.x : q.x + q.w, ty]];
    }
    if (!opts.labelled) return { points };
    const [[ax, ay], [bx, by]] = points as [[number, number], [number, number]];
    return ax === bx
        ? { points, label: { x: ax + 8, y: ay + Math.sign(by - ay) * small * 1.4 + small * 0.35, anchor: "start" } }
        : { points, label: { x: (ax + bx) / 2, y: ay - 6, anchor: "middle" } };
}
