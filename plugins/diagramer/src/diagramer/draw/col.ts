/**
 * Stacks pieces of diagramer.draw top to bottom
 *
 * Returns an invisible group as big as the pieces plus gaps; `align` places them horizontally.
 * @param opts.items Pieces, top to bottom.
 * @param opts.gap Space between pieces in grid steps (1 step = 8 px). @default 2 @minimum 0
 * @param opts.align Horizontal alignment. @default "center"
 * @param opts.id Selection name; a group without id is not selectable.
 * @param opts.widgetId Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection.
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Pieces, top to bottom. */
        items: types.diagramer.draw.Piece[];
        /** Space between pieces in grid steps (1 step = 8 px). @default 2 @minimum 0 */
        gap?: number;
        /** Horizontal alignment. @default "center" */
        align?: "start" | "center" | "end";
        /** Selection name; a group without id is not selectable. */
        id?: string;
        /** Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection. */
        widgetId?: string;
    },
): types.diagramer.draw.Piece {
    const gap = opts.gap ?? 2, w = Math.max(0, ...opts.items.map(p => p.w));
    let y = 0;
    const children = opts.items.map(p => { const c = { piece: p, y, x: opts.align === "start" ? 0 : opts.align === "end" ? w - p.w : Math.floor((w - p.w) / 2) }; y += p.h + gap; return c; });
    return { kind: "group", w, h: Math.max(0, y - gap), id: opts.id, widgetId: opts.widgetId, font: 15, children };
}
