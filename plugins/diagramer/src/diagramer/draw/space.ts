/**
 * Makes empty space of diagramer.draw: a gap of a given size inside row, col or wrap
 *
 * @param opts.w Width in grid steps. @default 0 @minimum 0
 * @param opts.h Height in grid steps. @default 0 @minimum 0
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Width in grid steps. @default 0 @minimum 0 */
        w?: number;
        /** Height in grid steps. @default 0 @minimum 0 */
        h?: number;
    },
): types.diagramer.draw.Piece {
    return { kind: "space", w: opts.w ?? 0, h: opts.h ?? 0, font: 15 };
}
