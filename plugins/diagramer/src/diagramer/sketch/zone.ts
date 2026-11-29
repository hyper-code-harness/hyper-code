/**
 * Makes a dashed titled area around one piece of a sketch diagram
 *
 * Use to group a layer or a subsystem (a row, column or grid of pieces) under a title; the zone stretches to the space its parent gives it. Returns plain data for diagramer.sketch.render.
 * @param opts.title Title drawn in the top-left corner.
 * @param opts.child The one piece inside, usually a row, column or grid.
 * @param opts.tone Colour role. @default "neutral"
 * @param opts.id Selection id and the name arrows use. @default the title
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Title drawn in the top-left corner. */
        title: string;
        /** The one piece inside, usually a row, column or grid. */
        child: types.diagramer.sketch.Node;
        /** Colour role. @default "neutral" */
        tone?: types.diagramer.sketch.Tone;
        /** Selection id and the name arrows use. @default the title */
        id?: string;
    },
): types.diagramer.sketch.Node {
    return { kind: "zone", label: opts.title, tone: opts.tone ?? "neutral", id: opts.id, children: [opts.child] };
}
