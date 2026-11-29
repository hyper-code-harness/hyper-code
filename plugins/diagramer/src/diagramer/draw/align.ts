/**
 * Makes a diagramer.draw layout hint: line pieces up on one axis by their centres
 *
 * `axis: "x"` gives the pieces the centre x of the first one (a column), `"y"` the centre y (a line). Pass to diagramer.draw.layout in `hints`; each moved piece takes everything inside it along.
 * @param opts.axis Axis to share.
 * @param opts.pieces First is the reference; the rest move.
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Axis to share. */
        axis: "x" | "y";
        /** First is the reference; the rest move. */
        pieces: types.diagramer.draw.Piece[];
    },
): types.diagramer.draw.Hint {
    return { kind: "align", axis: opts.axis, pieces: opts.pieces };
}
