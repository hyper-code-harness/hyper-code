/**
 * Arranges sketch pieces in a grid of equal cells, filled row by row
 *
 * Use for a set of similar pieces (workers, services) inside a zone of a sketch diagram. Returns plain data for diagramer.sketch.render.
 * @param opts.children Pieces in reading order.
 * @param opts.columns Cells per row. @minimum 1 @maximum 12
 * @param opts.gap Space between cells, px. @default 12 @minimum 0 @maximum 400
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Pieces in reading order. */
        children: types.diagramer.sketch.Node[];
        /** Cells per row. @minimum 1 @maximum 12 */
        columns: number;
        /** Space between cells, px. @default 12 @minimum 0 @maximum 400 */
        gap?: number;
    },
): types.diagramer.sketch.Node {
    return { kind: "grid", children: opts.children, columns: Math.min(12, Math.max(1, Math.floor(opts.columns))), gap: opts.gap ?? 12 };
}
