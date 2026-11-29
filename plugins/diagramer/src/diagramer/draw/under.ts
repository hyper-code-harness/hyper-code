/**
 * Makes a diagramer.draw layout hint: centre a piece horizontally under (or over) another
 *
 * Pass to diagramer.draw.layout in `hints`. The piece moves sideways with everything inside it; its vertical place stays where the tree put it. A move that lands on a neighbour is reported by diagramer.draw.check.
 * @param opts.piece Piece to move.
 * @param opts.anchor Piece to line up with.
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Piece to move. */
        piece: types.diagramer.draw.Piece;
        /** Piece to line up with. */
        anchor: types.diagramer.draw.Piece;
    },
): types.diagramer.draw.Hint {
    return { kind: "under", piece: opts.piece, anchor: opts.anchor };
}
