/** End of a wire: a piece (the side is chosen from where the other end is) or a piece with an explicit side, a fraction along it and an offset in grid steps (1 step = 8 px). */
export type End = types.diagramer.draw.Piece | {
    piece: types.diagramer.draw.Piece;
    side: "n" | "s" | "e" | "w" | "c";
    /** Fraction along the side, 0..1. */
    at?: number;
    dx?: number;
    dy?: number;
};
