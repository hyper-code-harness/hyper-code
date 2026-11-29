/**
 * Makes a cylinder (files, a database, a log on disk) with a title and an optional note line for a sketch diagram
 *
 * Use in a Diagramer board to make one piece of a hand-arranged sketch diagram; arrange pieces with diagramer.sketch.row/column/grid/zone, connect them with diagramer.sketch.arrow and draw with diagramer.sketch.render. Returns plain data — the size is measured from the text at render time.
 * @param opts.label Title line.
 * @param opts.note Optional second line in smaller grey text.
 * @param opts.tone Colour role. @default "neutral"
 * @param opts.id Selection id and the name arrows use. @default the label
 * @param opts.minWidth Smallest width in px. @default 0 @minimum 0
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Title line. */
        label: string;
        /** Optional second line in smaller grey text. */
        note?: string;
        /** Colour role. @default "neutral" */
        tone?: types.diagramer.sketch.Tone;
        /** Selection id and the name arrows use. @default the label */
        id?: string;
        /** Smallest width in px. @default 0 @minimum 0 */
        minWidth?: number;
    },
): types.diagramer.sketch.Node {
    return { kind: "drum", label: opts.label, note: opts.note, tone: opts.tone ?? "neutral", id: opts.id, minWidth: opts.minWidth };
}
