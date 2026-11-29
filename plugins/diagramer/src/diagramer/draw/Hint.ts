/** Placement hint applied by diagramer.draw.layout after the tree is placed: put a piece centred under another, or line pieces up on one axis. */
export type Hint =
    | { kind: "under"; piece: types.diagramer.draw.Piece; anchor: types.diagramer.draw.Piece }
    | { kind: "align"; axis: "x" | "y"; pieces: types.diagramer.draw.Piece[] };
