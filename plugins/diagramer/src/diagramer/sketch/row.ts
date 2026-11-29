/**
 * Arranges sketch pieces left to right, all as tall as the tallest
 *
 * Use for pieces of one layer side by side in a sketch diagram. With grow (default) extra width the parent gives is shared among the pieces; with grow false they keep their natural widths. Returns plain data for diagramer.sketch.render.
 * @param opts.children Pieces in order.
 * @param opts.gap Space between pieces, px. @default 16 @minimum 0 @maximum 400
 * @param opts.grow Share extra width among the pieces. @default true
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Pieces in order. */
        children: types.diagramer.sketch.Node[];
        /** Space between pieces, px. @default 16 @minimum 0 @maximum 400 */
        gap?: number;
        /** Share extra width among the pieces. @default true */
        grow?: boolean;
    },
): types.diagramer.sketch.Node {
    return { kind: "row", children: opts.children, gap: opts.gap ?? 16, grow: opts.grow ?? true };
}
