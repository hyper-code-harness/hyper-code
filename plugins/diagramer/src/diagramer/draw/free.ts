/**
 * Places pieces of diagramer.draw at your own offsets inside a group
 *
 * Use where the arrangement matters and you know it (a postmaster above its backends): give each piece x, y from the group's corner; negative offsets are fine — the group is shifted so its frame fits the content exactly. Outside, the group is an ordinary piece with a size, and wires still find the pieces inside.
 * @param opts.items Pieces with their offsets in grid steps (1 step = 8 px).
 * @param opts.id Selection name; a group without id is not selectable.
 * @param opts.widgetId Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection.
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Pieces with their offsets in grid steps (1 step = 8 px). */
        items: Array<{ piece: types.diagramer.draw.Piece; x: number; y: number }>;
        /** Selection name; a group without id is not selectable. */
        id?: string;
        /** Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection. */
        widgetId?: string;
    },
): types.diagramer.draw.Piece {
    const x0 = Math.min(0, ...opts.items.map(i => i.x)), y0 = Math.min(0, ...opts.items.map(i => i.y));
    const children = opts.items.map(i => ({ piece: i.piece, x: i.x - x0, y: i.y - y0 }));
    return { kind: "group", id: opts.id, widgetId: opts.widgetId, font: 15, children,
        w: Math.max(0, ...children.map(c => c.x + c.piece.w)), h: Math.max(0, ...children.map(c => c.y + c.piece.h)) };
}
