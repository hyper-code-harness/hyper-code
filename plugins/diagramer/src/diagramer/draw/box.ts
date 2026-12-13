/**
 * Frames a piece with a titled box of diagramer.draw that fits around it
 *
 * Use for groups and layers: the box is as big as its body plus padding and title (or `w`/`h` if larger — e.g. `w: other.w` to match another piece measured earlier). The body is centred horizontally unless `bodyAlign: "start"`. A box without body is a titled block.
 * @param opts.title Title; empty for a frame only.
 * @param opts.body Content piece.
 * @param opts.id Selection name `<sheet>.<id>`; derived from the title when absent.
 * @param opts.widgetId Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection.
 * @param opts.tone Fill from the sketch theme. @default "neutral"
 * @param opts.blackText Text in black (theme ink) instead of the tone colour; the fill and outline keep the tone. @default false
 * @param opts.dashed Dashed outline; a box is drawn as a folder (pale, dashed, coloured title) so the chips inside read as cards. @default true
 * @param opts.borderless Group card without an outline and with a paler fill (samurai theme), for the outer level so framed boxes inside it stand out. @default false
 * @param opts.font Title font size in px. @default 15 @minimum 8 @maximum 40
 * @param opts.pad Inner padding in grid steps (1 step = 8 px). @default 2 @minimum 0
 * @param opts.padTop Padding above the body in grid steps, when the top needs more air than the sides. @default pad @minimum 0
 * @param opts.titleAlign Title at the left or centred. @default "start"
 * @param opts.titleAbove Title sits on the top edge of the frame, half outside, like a fieldset legend, so the frame keeps its own padding. @default false
 * @param opts.bodyAlign Body at the left or centred. @default "center"
 * @param opts.w Minimum width in grid steps.
 * @param opts.h Minimum height in grid steps.
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Title; empty for a frame only. */
        title: string;
        /** Content piece. */
        body?: types.diagramer.draw.Piece;
        /** Selection name `<sheet>.<id>`; derived from the title when absent. */
        id?: string;
        /** Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection. */
        widgetId?: string;
        /** Fill from the sketch theme. @default "neutral" */
        tone?: types.diagramer.sketch.Tone | "plain" | "none";
        /** Dashed outline; a box is drawn as a folder (pale, dashed, coloured title) so the chips inside read as cards. @default true */
        dashed?: boolean;
        /** Text in black (theme ink) instead of the tone colour; the fill and outline keep the tone. @default false */
        blackText?: boolean;
        /** Group card without an outline and with a paler fill (samurai theme), for the outer level so framed boxes inside it stand out. @default false */
        borderless?: boolean;
        /** Title font size in px. @default 15 @minimum 8 @maximum 40 */
        font?: number;
        /** Inner padding in grid steps (1 step = 8 px). @default 2 @minimum 0 */
        pad?: number;
        /** Padding above the body in grid steps, when the top needs more air than the sides. @default pad @minimum 0 */
        padTop?: number;
        /** Title at the left or centred. @default "start" */
        titleAlign?: "start" | "center";
        /** Title sits on the top edge of the frame, half outside, like a fieldset legend, so the frame keeps its own padding. @default false */
        titleAbove?: boolean;
        /** Body at the left or centred. @default "center" */
        bodyAlign?: "start" | "center";
        /** Minimum width in grid steps. */
        w?: number;
        /** Minimum height in grid steps. */
        h?: number;
    },
): types.diagramer.draw.Piece {
    const S = 8, font = opts.font ?? 15, pad = opts.pad ?? 2, top = opts.padTop ?? pad;
    const t = opts.title ? ctx.fns.diagramer.draw.measure({ text: opts.title, font, bold: true }) : { w: 0, h: 0 };
    const above = !!opts.titleAbove && !!opts.title;
    const head = opts.title ? (above ? Math.ceil(t.h * 1.3 / 2 / S) : Math.ceil((t.h + font * 0.5) / S)) : 0; // above: half the title sits on the frame edge
    const b = opts.body;
    const w = Math.max(opts.w ?? 0, Math.ceil(t.w / S) + (above ? 0 : 2 * pad), (b?.w ?? 0) + 2 * pad);
    const h = Math.max(opts.h ?? 0, top + head + (b?.h ?? 0) + pad);
    const children = b ? [{ piece: b, x: opts.bodyAlign === "start" ? pad : Math.floor((w - b.w) / 2), y: (above ? head : 0) + top + (above ? 0 : head) + Math.floor((h - top - pad - head - b.h) / 2) }] : [];
    return { kind: "box", w, h, label: opts.title, id: opts.id, widgetId: opts.widgetId, tone: opts.tone ?? "neutral", dashed: opts.dashed ?? true, pad, bold: true, font, titleAlign: opts.titleAlign ?? "start", ...(above ? { titleAbove: head } : {}), ...(opts.blackText ? { blackText: true } : {}), ...(opts.borderless ? { borderless: true } : {}), children };
}
