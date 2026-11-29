/** Where a sketch arrow runs, from diagramer.sketch.route: its points from start to end and where its label goes. */
export type Path = {
    points: [number, number][];
    /** Label anchor; `anchor` is the SVG text-anchor to use. */
    label?: { x: number; y: number; anchor: "start" | "middle" };
};
