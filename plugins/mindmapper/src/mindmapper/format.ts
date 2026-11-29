/**
 * Writes a mind map tree as the TypeScript of a `.mindmap.ts` file
 *
 * Use to store a tree the agent built: the result default-exports `(ctx, m) => m.map(…)` with one
 * `m.b(text, children, { fold, doc })` call per branch, indented by depth, so the file reads like an outline.
 * mindmapper.load of the result gives the same tree back.
 * @param opts.root Centre of the map with all its branches.
 */
export default function (_ctx: Context, _session: Session | null, opts: {
    /** Centre of the map with all its branches. */
    root: types.mindmapper.Node;
}): string {
    const str = (s: string) => JSON.stringify(String(s ?? "").replace(/\s*\n\s*/g, " ").trim());
    const call = (fn: string, n: types.mindmapper.Node, depth: number): string => {
        const pad = "    ".repeat(depth);
        const o = [n.folded && n.children.length ? "fold: true" : "", n.doc ? `doc: ${str(n.doc)}` : ""].filter(Boolean);
        const tail = o.length ? `, { ${o.join(", ")} }` : "";
        if (!n.children.length) return o.length ? `${fn}(${str(n.text)}, []${tail})` : `${fn}(${str(n.text)})`;
        const kids = n.children.map(c => `${pad}    ${call("m.b", c, depth + 1)},\n`).join("");
        return `${fn}(${str(n.text)}, [\n${kids}${pad}]${tail})`;
    };
    return `export default function (ctx: Context, m: types.mindmapper.Scope) {\n    return ${call("m.map", opts.root, 1)};\n}\n`;
}
