/** One branch of a mind map: its text, whether it starts folded, an optional article and its children. */
export type Node = {
    /** Text shown on the branch (one line). */
    text: string;
    /** Children start hidden until the branch is unfolded (the authored default; the viewer keeps its own fold state). */
    folded?: boolean;
    /** Article about this branch: a .md or .html path relative to the map file, optionally with a #fragment. */
    doc?: string;
    /** Sub-branches in order. */
    children: Node[];
};
