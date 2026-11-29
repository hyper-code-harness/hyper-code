/** A piece of a kit drawing whose size is known as soon as it is built (like an envelope in Haskell diagrams); `draw` puts it at a top-left corner, writes SVG into `out.svg` and records named pieces in `out.at` for wires. */
export type Shape = {
    w: number;
    h: number;
    id?: string;
    draw: (x: number, y: number, out: { svg: string[]; at: Map<string, { x: number; y: number; w: number; h: number }>; labels: Record<string, string>; used: Set<string> }) => void;
};
