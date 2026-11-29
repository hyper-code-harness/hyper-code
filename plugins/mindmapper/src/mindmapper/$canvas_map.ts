// A mind map as a canvas tab (kind mindmapper.map): the plugin's read-only map page for one .mindmap.ts file in a frame.
// The page follows the file (the agent or an editor changes it) and opens branch articles in a side panel.

export const hint = "a collapsible, read-only mind map from a `.mindmap.ts` file kept with the docs — args `{ path }` relative to the project root, e.g. `{ path: \"docs/hyper.mindmap.ts\" }`; branches may link articles (`doc: \"x.md\"`) that open by double click; the map runs as code, so read a map you did not write first; the agent reads it with mindmapper.load({ path }) and rewrites it with mindmapper.write({ path, root, baseVersion }) or by editing the file";

export default {
    icon: "tree-structure",
    live: true,
    prepare(_ctx: Context, opts: { agentId: string; args: Record<string, any> }) {
        const path = String(opts.args.path ?? "").trim().replace(/^\.\//, "");
        if (!/\.mindmap\.ts$/.test(path) || path.includes("..") || path.length > 400) throw new Error("canvas mindmapper.map: args.path must be a .mindmap.ts file inside the project, e.g. docs/hyper.mindmap.ts");
        return { args: { path }, title: `Mind map · ${path.split("/").pop()!.replace(/\.mindmap\.ts$/, "")}` };
    },
    render(ctx: Context, opts: { agentId: string; item: types.canvas.Item }) {
        const esc = (text: string) => ctx.fns.w.escape({ text });
        const src = `/mindmapper/map?path=${encodeURIComponent(String(opts.item.args.path))}`;
        return `<iframe data-canvas-frame="${opts.item.id}" src="${esc(src)}" title="${esc(opts.item.title)}" class="block h-full w-full border-0 bg-base-100"></iframe>`;
    },
    describe(_ctx: Context, opts: { item: types.canvas.Item }) {
        return `Mind map ${opts.item.args.path} — read it with mindmapper.load({ path: "${opts.item.args.path}" }), rewrite with mindmapper.write({ path, root, baseVersion }) or edit the file; state.node is the branch the person selected (texts from the centre joined by " / "), state.doc the article open in the popup`;
    },
} satisfies types.canvas.Kind;
