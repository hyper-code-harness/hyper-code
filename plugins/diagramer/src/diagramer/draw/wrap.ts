/**
 * Flows pieces of diagramer.draw into rows that break at a width, like words in a paragraph
 *
 * Use for a bag of chips (file systems, background processes) whose count may change. Rows are centred unless `align: "start"`.
 * @param opts.items Pieces in reading order.
 * @param opts.width Maximum row width in grid steps (1 step = 8 px). @minimum 2
 * @param opts.gap Space between pieces and rows in grid steps. @default 1 @minimum 0
 * @param opts.align Row alignment. @default "center"
 * @param opts.id Selection name; a group without id is not selectable.
 * @param opts.widgetId Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection.
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Pieces in reading order. */
        items: types.diagramer.draw.Piece[];
        /** Maximum row width in grid steps (1 step = 8 px). @minimum 2 */
        width: number;
        /** Space between pieces and rows in grid steps. @default 1 @minimum 0 */
        gap?: number;
        /** Row alignment. @default "center" */
        align?: "start" | "center";
        /** Selection name; a group without id is not selectable. */
        id?: string;
        /** Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection. */
        widgetId?: string;
    },
): types.diagramer.draw.Piece {
    const gap = opts.gap ?? 1, rows: types.diagramer.draw.Piece[][] = [];
    let cur: types.diagramer.draw.Piece[] = [], cw = 0;
    for (const p of opts.items) {
        const nw = cur.length ? cw + gap + p.w : p.w;
        if (cur.length && nw > opts.width) { rows.push(cur); cur = [p]; cw = p.w; } else { cur.push(p); cw = nw; }
    }
    if (cur.length) rows.push(cur);
    const widths = rows.map(r => r.reduce((a, p) => a + p.w, 0) + gap * (r.length - 1));
    const w = Math.max(0, ...widths), children: NonNullable<types.diagramer.draw.Piece["children"]> = [];
    let y = 0;
    rows.forEach((r, i) => {
        const rh = Math.max(...r.map(p => p.h));
        let x = opts.align === "start" ? 0 : Math.floor((w - widths[i]!) / 2);
        for (const p of r) { children.push({ piece: p, x, y: y + Math.floor((rh - p.h) / 2) }); x += p.w + gap; }
        y += rh + gap;
    });
    return { kind: "group", w, h: Math.max(0, y - gap), id: opts.id, widgetId: opts.widgetId, font: 15, children };
}
