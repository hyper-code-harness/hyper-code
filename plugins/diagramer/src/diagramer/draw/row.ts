/**
 * Puts pieces of diagramer.draw side by side, left to right
 *
 * Returns an invisible group as big as the pieces plus gaps; `align` places them on the cross axis. Use col for top to bottom, wrap for rows that break at a width.
 * @param opts.items Pieces, left to right.
 * @param opts.gap Space between pieces in grid steps (1 step = 8 px). @default 2 @minimum 0
 * @param opts.align Vertical alignment. @default "center"
 * @param opts.id Selection name; a group without id is not selectable.
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Pieces, left to right. */
        items: types.diagramer.draw.Piece[];
        /** Space between pieces in grid steps (1 step = 8 px). @default 2 @minimum 0 */
        gap?: number;
        /** Vertical alignment. @default "center" */
        align?: "start" | "center" | "end";
        /** Selection name; a group without id is not selectable. */
        id?: string;
    },
): types.diagramer.draw.Piece {
    const gap = opts.gap ?? 2, h = Math.max(0, ...opts.items.map(p => p.h));
    let x = 0;
    const children = opts.items.map(p => { const c = { piece: p, x, y: opts.align === "start" ? 0 : opts.align === "end" ? h - p.h : Math.floor((h - p.h) / 2) }; x += p.w + gap; return c; });
    return { kind: "group", w: Math.max(0, x - gap), h, id: opts.id, font: 15, children };
}
