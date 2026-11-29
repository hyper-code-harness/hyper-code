/**
 * Makes a text piece of diagramer.draw: a caption with its measured size
 *
 * Use for captions and explanations inside boxes. `width` wraps the text to that width. The result is plain data (`.w`, `.h` known at once) to compose with row/col/box and to refer to from wires.
 * @param opts.text Text; "\n" starts a new line.
 * @param opts.id Selection name `<sheet>.<id>`; derived from the text when absent.
 * @param opts.widgetId Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection.
 * @param opts.font Font size in px. @default 13 @minimum 8 @maximum 40
 * @param opts.width Wrap to this width in grid steps (1 step = 8 px). @minimum 2
 * @param opts.bold Bold. @default false
 * @param opts.muted Grey instead of ink. @default true
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Text; "\n" starts a new line. */
        text: string;
        /** Selection name `<sheet>.<id>`; derived from the text when absent. */
        id?: string;
        /** Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection. */
        widgetId?: string;
        /** Font size in px. @default 13 @minimum 8 @maximum 40 */
        font?: number;
        /** Wrap to this width in grid steps (1 step = 8 px). @minimum 2 */
        width?: number;
        /** Bold. @default false */
        bold?: boolean;
        /** Grey instead of ink. @default true */
        muted?: boolean;
    },
): types.diagramer.draw.Piece {
    const font = opts.font ?? 13;
    const m = ctx.fns.diagramer.draw.measure({ text: opts.text, font, bold: opts.bold, width: opts.width ? opts.width * 8 : undefined });
    return { kind: "text", w: Math.ceil(m.w / 8), h: Math.ceil(m.h / 8), label: m.lines.join("\n"), id: opts.id, widgetId: opts.widgetId, font, bold: opts.bold, muted: opts.muted ?? true };
}
