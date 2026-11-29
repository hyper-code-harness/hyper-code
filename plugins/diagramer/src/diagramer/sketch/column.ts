/**
 * Arranges sketch pieces top to bottom, all as wide as the column
 *
 * Use for the layers of a sketch diagram; a larger gap leaves room for arrow labels between layers. Returns plain data for diagramer.sketch.render.
 * @param opts.children Pieces from top to bottom.
 * @param opts.gap Space between pieces, px. @default 16 @minimum 0 @maximum 400
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Pieces from top to bottom. */
        children: types.diagramer.sketch.Node[];
        /** Space between pieces, px. @default 16 @minimum 0 @maximum 400 */
        gap?: number;
    },
): types.diagramer.sketch.Node {
    return { kind: "column", children: opts.children, gap: opts.gap ?? 16 };
}
