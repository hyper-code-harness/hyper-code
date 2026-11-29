/**
 * Puts a parent piece of diagramer.draw centred above a row of its children — a process and its forks, a Deployment and its pods
 *
 * Use instead of placing by hand with free when one piece owns several below it. Returns an invisible group; pass the same parent and children to fan to draw the arrows after layout.
 * @param opts.parent Piece on top.
 * @param opts.children Pieces in the row below, left to right.
 * @param opts.gap Space between the children in grid steps (1 step = 8 px). @default 2 @minimum 0
 * @param opts.drop Space between the parent and the row in grid steps; leave room for a fan label. @default 5 @minimum 1
 * @param opts.id Selection name; a group without id is not selectable.
 * @param opts.widgetId Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection.
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Piece on top. */
        parent: types.diagramer.draw.Piece;
        /** Pieces in the row below, left to right. */
        children: types.diagramer.draw.Piece[];
        /** Space between the children in grid steps (1 step = 8 px). @default 2 @minimum 0 */
        gap?: number;
        /** Space between the parent and the row in grid steps; leave room for a fan label. @default 5 @minimum 1 */
        drop?: number;
        /** Selection name; a group without id is not selectable. */
        id?: string;
        /** Full widget id used as is for data-widget-id (no `<sheet>.` prefix), like widgetId of the w.* kit; overrides id for selection. */
        widgetId?: string;
    },
): types.diagramer.draw.Piece {
    const row = ctx.fns.diagramer.draw.row({ items: opts.children, gap: opts.gap ?? 2, align: "start" });
    return ctx.fns.diagramer.draw.col({ items: [opts.parent, row], gap: opts.drop ?? 5, id: opts.id, widgetId: opts.widgetId });
}
