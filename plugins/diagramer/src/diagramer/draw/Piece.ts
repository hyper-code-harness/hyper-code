/** A measured piece of a diagramer.draw diagram: plain data whose size is known when it is built; a container keeps its children with their offsets from its own top-left corner. */
export type Piece = {
    /** What it draws: a text line, a filled chip, a cylinder, a framed box with a title, an invisible group, or empty space. */
    kind: "text" | "chip" | "drum" | "box" | "group" | "space";
    /** Width in grid steps (1 step = 8 px). */
    w: number;
    /** Height in grid steps. */
    h: number;
    /** Text of a chip, drum or text, title of a box. */
    label?: string;
    /** Smaller second line under the label of a chip or drum. */
    note?: string;
    /** Name in the selection id `<sheet>.<id>`; derived from the label when absent. */
    id?: string;
    /** Full widget id taken verbatim as data-widget-id. */
    widgetId?: string;
    /** Fill tone from the sketch theme. */
    tone?: types.diagramer.sketch.Tone | "plain" | "none";
    /** Dashed outline (box). */
    dashed?: boolean;
    /** Bold label. */
    bold?: boolean;
    /** Muted colour (text). */
    muted?: boolean;
    /** Inner padding of a box in grid steps. */
    pad?: number;
    /** Font size the piece was measured with, in px. */
    font: number;
    /** Where a box title sits. */
    titleAlign?: "start" | "center";
    /** Children with offsets from this piece's top-left corner. */
    children?: Array<{ piece: Piece; x: number; y: number }>;
};
