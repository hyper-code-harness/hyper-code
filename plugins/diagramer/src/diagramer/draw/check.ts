/**
 * Finds what is wrong with a laid-out diagramer.draw diagram and says it in words
 *
 * Use after every change instead of looking at the picture: pieces that overlap (neither inside the other), a piece sticking out of its frame, arrow segments that run through a piece they neither start nor end in (frames around the ends are fine), arrows that cross a box title, labels that hit boxes, each other or another arrow, and a diagram wider than `maxWidth`. Returns an empty list when the diagram is clean; diagramer.draw.report gives the same problems as data with sizes and a fix.
 * @param opts.layout Result of diagramer.draw.layout.
 * @param opts.wires Wires from link and fan. @default []
 * @param opts.maxWidth Widest acceptable diagram in grid steps (1 step = 8 px). @minimum 10
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Result of diagramer.draw.layout. */
        layout: types.diagramer.draw.Placed;
        /** Wires from link and fan. @default [] */
        wires?: types.diagramer.draw.Wire[];
        /** Widest acceptable diagram in grid steps (1 step = 8 px). @minimum 10 */
        maxWidth?: number;
    },
): string[] {
    return ctx.fns.diagramer.draw.report(opts).map(i => i.text);
}
