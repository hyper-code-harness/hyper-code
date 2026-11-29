import { mkdir, rename, unlink } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Creates or replaces a mind map file from a tree, refusing to overwrite a version it has not seen
 *
 * Use when the agent drafts or rewrites a map as plain branches (`m.map` / `m.b` calls through mindmapper.format,
 * including `fold` and `doc`). Pass the `version` from mindmapper.load as `baseVersion`: the write happens only if
 * the file still has that content (`""` or omitted = the file must not exist yet), checked under a per-file lock and
 * written atomically (temp file + rename). For a computed map write the file itself with the write tool. Open
 * mindmapper.map tabs show the new version within a couple of seconds. Saving is not committing: commit and push the
 * file with the docs as usual.
 * @param opts.path Map file, e.g. docs/hyper.mindmap.ts.
 * @param opts.root Centre of the map with all its branches.
 * @param opts.baseVersion Version the change is based on; empty for a new file.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Map file relative to the project root, e.g. docs/hyper.mindmap.ts. */
    path: string;
    /** Centre of the map with all its branches. */
    root: types.mindmapper.Node;
    /** Version from mindmapper.load the change is based on; empty or omitted creates a new file only. @default  */
    baseVersion?: string;
}): Promise<{ path: string; rel: string; version: string; branches: number; canvas: { kind: "mindmapper.map"; args: { path: string } } }> {
    const f = await ctx.fns.mindmapper.file({ path: opts.path });
    const st = ((ctx.state as any).mindmapper ??= { locks: new Map<string, Promise<unknown>>() }) as { locks: Map<string, Promise<unknown>> };
    const prev = st.locks.get(f.path) ?? Promise.resolve();
    const run = prev.catch(() => {}).then(async () => {
        const file = Bun.file(f.path);
        const current = (await file.exists()) ? new Bun.CryptoHasher("sha256").update(await file.bytes()).digest("hex") : "";
        if (current !== (opts.baseVersion ?? "")) throw new Error(`mindmapper: ${f.rel} changed since version ${(opts.baseVersion || "(new)").slice(0, 12)} (now ${current.slice(0, 12) || "missing"}); load it again and reapply the change`);
        const text = ctx.fns.mindmapper.format({ root: opts.root });
        await mkdir(dirname(f.path), { recursive: true });
        const tmp = `${f.path}.${process.pid}.${Date.now()}.tmp`;
        try { await Bun.write(tmp, text); await rename(tmp, f.path); } catch (e) { await unlink(tmp).catch(() => {}); throw e; }
        return new Bun.CryptoHasher("sha256").update(text).digest("hex");
    });
    st.locks.set(f.path, run);
    try {
        const version = await run;
        const count = (n: types.mindmapper.Node): number => n.children.reduce((s, c) => s + 1 + count(c), 0);
        return { path: f.path, rel: f.rel, version, branches: count(opts.root), canvas: { kind: "mindmapper.map", args: { path: f.rel } } };
    } finally { if (st.locks.get(f.path) === run) st.locks.delete(f.path); }
}
