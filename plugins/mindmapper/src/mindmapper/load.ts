/**
 * Runs a `.mindmap.ts` file and returns its tree with the content version
 *
 * Use to read a map. The file default-exports `(ctx, m) => m.map(centre, [m.b(text, children?, { fold?, doc? }), …])` and
 * may compute branches with ordinary code (loops, data, other ctx.fns calls) — it runs with full ctx, so read a map
 * you did not write before loading it. The module is imported anonymously (never registered in ctx.fns) under a URL
 * keyed by the content hash, so an unchanged file is not re-imported. `version` is the sha-256 of the file bytes;
 * pass it to mindmapper.write as `baseVersion`. A missing file gives a map with just its centre and version "".
 * @param opts.path Map file, e.g. docs/hyper.mindmap.ts.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Map file relative to the project root, e.g. docs/hyper.mindmap.ts. */
    path: string;
}): Promise<{ path: string; rel: string; exists: boolean; root: types.mindmapper.Node; version: string; error?: string }> {
    const f = await ctx.fns.mindmapper.file({ path: opts.path });
    const file = Bun.file(f.path);
    const title = f.rel.split("/").pop()!.replace(/\.mindmap\.ts$/, "");
    if (!(await file.exists())) return { path: f.path, rel: f.rel, exists: false, root: { text: title, children: [] }, version: "" };
    const bytes = await file.bytes();
    const version = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
    const node = (text: string, children: types.mindmapper.Node[] = [], o: { fold?: boolean; doc?: string } = {}): types.mindmapper.Node =>
        ({ text: String(text), ...(o.fold && children.length ? { folded: true } : {}), ...(o.doc ? { doc: String(o.doc) } : {}), children });
    const m: types.mindmapper.Scope = { path: f.rel, map: node, b: node };
    try {
        const mod = await import(`${f.path}?v=${version.slice(0, 16)}`);
        const root = await mod.default(ctx, m);
        const ok = (n: any, d: number): boolean => d < 64 && n && typeof n.text === "string" && Array.isArray(n.children) && n.children.every((c: any) => ok(c, d + 1));
        if (!ok(root, 0)) throw new Error("the default export must return m.map(…)");
        return { path: f.path, rel: f.rel, exists: true, root, version };
    } catch (e: any) {
        const msg = String(e?.message ?? e);
        return { path: f.path, rel: f.rel, exists: true, root: { text: `${title}: ошибка`, children: [{ text: msg.slice(0, 200), children: [] }] }, version, error: msg };
    }
}
