/** One piece of a sketch diagram as plain data: a box, drum, text, zone, or a row/column/grid of pieces. Made by diagramer.sketch.box/drum/text/zone/row/column/grid; sizes and places are added by diagramer.sketch.layout. */
export type Node = {
    kind: "box" | "drum" | "text" | "zone" | "row" | "column" | "grid";
    /** Selection id and the name arrows use; defaults to the label. */
    id?: string;
    label?: string;
    /** Second, smaller line of a box or drum. */
    note?: string;
    tone?: types.diagramer.sketch.Tone;
    children?: Node[];
    /** Space between children, px. */
    gap?: number;
    /** Cells per row of a grid. */
    columns?: number;
    /** Whether a row shares extra width among its children. */
    grow?: boolean;
    minWidth?: number;
};
