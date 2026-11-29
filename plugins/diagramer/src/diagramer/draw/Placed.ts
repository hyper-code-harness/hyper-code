/** Result of diagramer.draw.layout: every piece of the tree with its absolute rectangle, keyed by the piece object itself. */
export type Placed = {
    /** Top piece. */
    root: types.diagramer.draw.Piece;
    /** Width of the whole diagram including the margin, in grid steps (1 step = 8 px). */
    w: number;
    /** Height of the whole diagram including the margin, in grid steps. */
    h: number;
    /** Absolute rectangle of every piece. */
    boxes: Map<types.diagramer.draw.Piece, types.diagramer.draw.Rect>;
    /** Parent of every piece except the root. */
    parent: Map<types.diagramer.draw.Piece, types.diagramer.draw.Piece>;
    /** Pieces in drawing order, parents before children. */
    order: types.diagramer.draw.Piece[];
};
