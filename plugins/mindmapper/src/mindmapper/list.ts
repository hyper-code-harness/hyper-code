import { relative, sep } from "node:path";

/**
 * Lists the mind maps of the project: every `.mindmap.ts` file outside hidden directories, `node_modules` and `src`
 *
 * Use to find which maps exist before opening or editing one; each row gives the path to pass to mindmapper.load,
 * mindmapper.write or the mindmapper.map canvas tab, with size and modification time. Does not run the maps.
 * @param opts.limit Maximum number of maps to return. @default 200 @minimum 1 @maximum 2000
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Maximum number of maps to return. @default 200 @minimum 1 @maximum 2000 */
    limit?: number;
}): Promise<Array<{ path: string; bytes: number; mtime: number }>> {
    const root = ctx.fns.procs.project.projectRoot({});
    const limit = Math.max(1, Math.min(2000, opts.limit ?? 200));
    const out: Array<{ path: string; bytes: number; mtime: number }> = [];
    for await (const abs of new Bun.Glob("**/*.mindmap.ts").scan({ cwd: root, absolute: true, dot: false, followSymlinks: false })) {
        const rel = relative(root, abs);
        const parts = rel.split(sep);
        if (parts.some(p => p.startsWith(".") || p === "node_modules") || parts.slice(0, -1).includes("src")) continue;
        const file = Bun.file(abs);
        out.push({ path: parts.join("/"), bytes: file.size, mtime: file.lastModified });
        if (out.length >= limit) break;
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
}
