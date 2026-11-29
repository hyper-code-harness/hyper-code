/**
 * Computes the gap in grid steps that a labelled arrow needs between two pieces
 *
 * Use as the `gap` of diagramer.draw.row or col when an arrow with a label runs across that gap: the result is the label width plus a step of air on each side, so diagramer.draw.check does not report the label overlapping the boxes or being longer than its segment. Measures with the font arrow labels are drawn in.
 * @param opts.label Text of the arrow label that has to fit.
 * @param opts.min Smallest gap to return, in grid steps. @default 2 @minimum 0
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Text of the arrow label that has to fit. */
        label: string;
        /** Smallest gap to return, in grid steps. @default 2 @minimum 0 */
        min?: number;
    },
): number {
    const w = ctx.fns.diagramer.draw.measure({ text: opts.label, font: 13 }).w / 8;
    return Math.max(opts.min ?? 2, Math.ceil(w + 0.5) + 2);
}
