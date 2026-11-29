/**
 * Frames a piece with a titled box of diagramer.draw that fits around it
 *
 * Use for groups and layers: the box is as big as its body plus padding and title (or `w`/`h` if larger — e.g. `w: other.w` to match another piece measured earlier). The body is centred horizontally unless `bodyAlign: "start"`. A box without body is a titled block.
 * @param opts.title Title; empty for a frame only.
 * @param opts.body Content piece.
 * @param opts.id Selection name `<sheet>.<id>`; derived from the title when absent.
 * @param opts.widgetId Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection.
 * @param opts.tone Fill from the sketch theme. @default "neutral"
 * @param opts.dashed Dashed outline; a box is drawn as a folder (pale, dashed, coloured title) so the chips inside read as cards. @default true
 * @param opts.font Title font size in px. @default 15 @minimum 8 @maximum 40
 * @param opts.pad Inner padding in grid steps (1 step = 8 px). @default 2 @minimum 0
 * @param opts.titleAlign Title at the left or centred. @default "start"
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
        /** Title font size in px. @default 15 @minimum 8 @maximum 40 */
        font?: number;
        /** Inner padding in grid steps (1 step = 8 px). @default 2 @minimum 0 */
        pad?: number;
        /** Title at the left or centred. @default "start" */
        titleAlign?: "start" | "center";
        /** Body at the left or centred. @default "center" */
        bodyAlign?: "start" | "center";
        /** Minimum width in grid steps. */
        w?: number;
        /** Minimum height in grid steps. */
        h?: number;
    },
): types.diagramer.draw.Piece {
    const S = 8, font = opts.font ?? 15, pad = opts.pad ?? 2;
    const t = opts.title ? ctx.fns.diagramer.draw.measure({ text: opts.title, font, bold: true }) : { w: 0, h: 0 };
    const head = opts.title ? Math.ceil((t.h + font * 0.5) / S) : 0;
    const b = opts.body;
    const w = Math.max(opts.w ?? 0, Math.ceil(t.w / S) + 2 * pad, (b?.w ?? 0) + 2 * pad);
    const h = Math.max(opts.h ?? 0, pad + head + (b?.h ?? 0) + pad);
    const children = b ? [{ piece: b, x: opts.bodyAlign === "start" ? pad : Math.floor((w - b.w) / 2), y: pad + head + Math.floor((h - 2 * pad - head - b.h) / 2) }] : [];
    return { kind: "box", w, h, label: opts.title, id: opts.id, widgetId: opts.widgetId, tone: opts.tone ?? "neutral", dashed: opts.dashed ?? true, pad, bold: true, font, titleAlign: opts.titleAlign ?? "start", children };
}
