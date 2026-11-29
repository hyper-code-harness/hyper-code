type S = types.diagramer.Shape;
type Tone = types.diagramer.sketch.Tone | "plain" | "none";
/** Anchor of a wire point: `"id.s"`, `"id.s@0.3"` (30% along that side), `"id.e+(12,-4)"` (offset), `"a.s |- b.e"` (x of a, y of b), `"a.e -| b.n"` (x of b, y of a), or absolute `[x, y]`. Sides: n s e w c ne nw se sw. */
type At = string | [number, number];
type Wire = { points: At[]; head?: "end" | "both" | "none"; label?: string; labelAt?: At; dashed?: boolean; id?: string; fan?: { from: At; to: At[]; drop: number } };

/** Synchronous drawing constructors from diagramer.kit: build pieces with known sizes, compose them, connect named pieces with wires, render. */
export type KitTools = {
    /** Theme colours and font sizes in use. */
    style: types.diagramer.sketch.Theme;
    /** Text width in px at a font size and weight. */
    measure: (text: string, size?: number, weight?: number) => number;
    /** A free label; `\n` breaks lines; `rotate: -90` stands it on its side. */
    text: (label: string, o?: { id?: string; size?: number; muted?: boolean; bold?: boolean; align?: "start" | "middle"; rotate?: 0 | -90 }) => S;
    /** A small rounded chip with a centred label: a module, a device, a command. */
    chip: (label: string, o?: { id?: string; tone?: Tone; w?: number; h?: number; size?: number }) => S;
    /** A rectangle with a title and an optional body inside (TikZ fit): grows to its content, or to w/h when larger. Without a body the title is centred. */
    box: (title: string, o?: { id?: string; tone?: Tone; body?: S; w?: number; h?: number; pad?: number; gap?: number; dashed?: boolean; bold?: boolean; size?: number; titleAlign?: "start" | "middle"; bodyAlign?: "start" | "middle" | "end"; round?: number }) => S;
    /** Side by side; align is vertical. */
    row: (children: S[], o?: { gap?: number; align?: "start" | "center" | "end" }) => S;
    /** One above another; align is horizontal. */
    col: (children: S[], o?: { gap?: number; align?: "start" | "center" | "end" }) => S;
    /** Flow into lines no wider than width, like words in a paragraph. */
    wrap: (children: S[], o: { width: number; gap?: number; align?: "start" | "center" }) => S;
    /** Cells of equal size, `columns` per line. */
    grid: (children: S[], o: { columns: number; gap?: number }) => S;
    /** Empty space. */
    space: (w: number, h?: number) => S;
    /** Space around a piece: one number or per side. */
    pad: (child: S, p: number | { l?: number; r?: number; t?: number; b?: number }) => S;
    /** Pieces at offsets you choose, relative to this group's corner; the group is their bounding box. */
    place: (items: [S, number, number][], o?: { id?: string }) => S;
    /** A row whose pieces stand under anchors already drawn (e.g. a device under its driver: `[chip, "driver.s"]`); pieces without an anchor follow the previous one; overlaps are pushed right. Draw the anchored pieces first (earlier in a col). */
    under: (items: [S, At | null][], o: { w: number; gap?: number }) => S;
    /** A line through points (anchors), with an arrowhead at the end by default. */
    wire: (points: At[], o?: Omit<Wire, "points" | "fan">) => Wire;
    /** Shorthand: `-|` goes across then down, `|-` down then across, `|-|` down, across at mid, down; `-` straight. */
    link: (from: At, to: At, route?: "-" | "-|" | "|-" | "|-|", o?: Omit<Wire, "points" | "fan"> & { mid?: number }) => Wire;
    /** One trunk splitting into branches: down from `from`, a horizontal bus `drop` px lower (midway by default), then down into each target. */
    fan: (from: At, to: At[], o?: { drop?: number }) => Wire;
    /** Draws the composed root and its wires as one selectable sheet (diagramer.selectable). */
    render: (o: { sheet: string; root: S; wires?: Wire[]; margin?: number; maxScale?: number }) => string;
};
