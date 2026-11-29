/** One problem found by diagramer.draw.report: what kind, which pieces, where (grid steps, 1 step = 8 px), how big, and what to change. */
export type Issue = {
    /** overlap · outside · through · title · label-box · label-long · label-label · label-wire · too-wide */
    kind: "overlap" | "outside" | "through" | "title" | "label-box" | "label-long" | "label-label" | "label-wire" | "too-wide";
    /** The same problem as one sentence, as diagramer.draw.check returns it. */
    text: string;
    /** Name of the first thing involved: a piece id or first label line, or `arrow <label>`. */
    a: string;
    /** Name of the second thing, when there is one. */
    b?: string;
    /** Rectangle of the first thing. */
    aRect?: types.diagramer.draw.Rect;
    /** Rectangle of the second thing. */
    bRect?: types.diagramer.draw.Rect;
    /** Where they meet: the shared rectangle, or the part that sticks out. */
    at?: types.diagramer.draw.Rect;
    /** Shift in whole grid steps that would clear it (the smaller of the two axes), 0 when not a matter of distance. */
    by: number;
    /** Concrete advice in words. */
    fix: string;
};
