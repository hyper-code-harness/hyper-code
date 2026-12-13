/**
 * Makes a filled, rounded block of diagramer.draw sized to its label and optional note
 *
 * Use for the named things of a diagram: processes, modules, buffers. Size comes from the measured text; `w`/`h` set a minimum. Plain data: keep it in a variable and pass the same object to link/fan/under/align.
 * @param opts.label Main text; "\n" starts a new line.
 * @param opts.note Smaller grey line(s) under the label.
 * @param opts.id Selection name `<sheet>.<id>`; derived from the label when absent.
 * @param opts.widgetId Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection.
 * @param opts.tone Fill from the sketch theme. @default "neutral"
 * @param opts.font Label font size in px. @default 15 @minimum 8 @maximum 40
 * @param opts.w Minimum width in grid steps (1 step = 8 px).
 * @param opts.h Minimum height in grid steps.
 * @param opts.blackText Text in black (theme ink) instead of the tone colour; the fill and outline keep the tone. @default false
 * @param opts.outline Solid outline in its tone on a white fill instead of a pale fill (samurai theme) — for cards inside a filled group. @default false
 * @param opts.noteWidth Wrap the note to this width in grid steps. @minimum 5
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Main text; "\n" starts a new line. */
        label: string;
        /** Smaller grey line(s) under the label. */
        note?: string;
        /** Selection name `<sheet>.<id>`; derived from the label when absent. */
        id?: string;
        /** Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection. */
        widgetId?: string;
        /** Fill from the sketch theme. @default "neutral" */
        tone?: types.diagramer.sketch.Tone | "plain" | "none";
        /** Label font size in px. @default 15 @minimum 8 @maximum 40 */
        font?: number;
        /** Minimum width in grid steps (1 step = 8 px). */
        w?: number;
        /** Minimum height in grid steps. */
        h?: number;
        /** Wrap the note to this width in grid steps. @minimum 5 */
        noteWidth?: number;
        /** Solid outline in its tone on a white fill instead of a pale fill (samurai theme) — for cards inside a filled group. @default false */
        outline?: boolean;
        /** Text in black (theme ink) instead of the tone colour; the fill and outline keep the tone. @default false */
        blackText?: boolean;
    },
): types.diagramer.draw.Piece {
    const S = 8;
    const font = opts.font ?? 15, small = Math.round(font * 0.8);
    const l = ctx.fns.diagramer.draw.measure({ text: opts.label, font });
    const n = opts.note ? ctx.fns.diagramer.draw.measure({ text: opts.note, font: small, width: opts.noteWidth ? opts.noteWidth * S : undefined }) : null;
    const padX = Math.round(font * 0.8), padY = Math.round(font * 0.45);
    const w = Math.max(opts.w ?? 0, Math.ceil((Math.max(l.w, n?.w ?? 0) + 2 * padX) / S));
    const h = Math.max(opts.h ?? 0, Math.ceil((l.h + (n ? n.h + 2 : 0) + 2 * padY) / S));
    return { kind: "chip", w, h, label: opts.label, note: n?.lines.join("\n"), id: opts.id, widgetId: opts.widgetId, tone: opts.tone, font, ...(opts.outline ? { outline: true } : {}), ...(opts.blackText ? { blackText: true } : {}) };
}
