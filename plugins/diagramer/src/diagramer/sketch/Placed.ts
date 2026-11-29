/** A sketch piece with its final place and size in px, as returned by diagramer.sketch.layout. */
export type Placed = Omit<types.diagramer.sketch.Node, "children"> & { x: number; y: number; w: number; h: number; children: Placed[] };
