/** Helpers a `.mindmap.ts` file builds its tree with: `m.map(centre, branches)` and `m.b(text, children?, { fold?, doc? })`. */
export type Scope = {
    /** Path of the map file relative to the project root. */
    path: string;
    /** The centre of the map with its first-level branches. */
    map: (text: string, children?: types.mindmapper.Node[], opts?: { fold?: boolean; doc?: string }) => types.mindmapper.Node;
    /** One branch with optional children; `fold: true` shows it folded, `doc` links its article (.md/.html relative to the map). */
    b: (text: string, children?: types.mindmapper.Node[], opts?: { fold?: boolean; doc?: string }) => types.mindmapper.Node;
};
