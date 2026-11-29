/**
 * Makes a cylinder of diagramer.draw — storage: files, a log, a database — sized to its label and note
 *
 * Same as diagramer.draw.chip but drawn as a drum; the caps add height.
 * @param opts.label Main text.
 * @param opts.note Smaller grey line(s) under the label.
 * @param opts.id Selection name `<sheet>.<id>`; derived from the label when absent.
 * @param opts.widgetId Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection.
 * @param opts.tone Fill from the sketch theme. @default "green"
 * @param opts.font Label font size in px. @default 15 @minimum 8 @maximum 40
 * @param opts.w Minimum width in grid steps (1 step = 8 px).
 * @param opts.noteWidth Wrap the note to this width in grid steps. @minimum 5
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Main text. */
        label: string;
        /** Smaller grey line(s) under the label. */
        note?: string;
        /** Selection name `<sheet>.<id>`; derived from the label when absent. */
        id?: string;
        /** Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection. */
        widgetId?: string;
        /** Fill from the sketch theme. @default "green" */
        tone?: types.diagramer.sketch.Tone | "plain" | "none";
        /** Label font size in px. @default 15 @minimum 8 @maximum 40 */
        font?: number;
        /** Minimum width in grid steps (1 step = 8 px). */
        w?: number;
        /** Wrap the note to this width in grid steps. @minimum 5 */
        noteWidth?: number;
    },
): types.diagramer.draw.Piece {
    const c = ctx.fns.diagramer.draw.chip({ ...opts, tone: opts.tone ?? "green" });
    return { ...c, kind: "drum", h: c.h + 2 };
}
