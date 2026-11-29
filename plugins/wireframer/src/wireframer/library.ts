/**
 * Says which widget library the boards are drawn with: the folders its functions live in and a stamp that changes when any file in them does.
 *
 * Use to tell whether a drawing is still current (wireframer.document puts the stamp into its digest) and which folders to watch besides the design itself (wireframer.watch). The library is what a board may call: `w.*`, `markdown.*`, this plugin's board and cards helpers and the diagram library (`diagramer.*`, `diagrams.*`, `svg.flowHelpers`) — wherever the registry says they are, `.hyper` overrides included. The answer is kept for a moment; `fresh` reads the folders again.
 * @param opts.fresh Read the folders again instead of using the answer of the last moment. @default false
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Read the folders again instead of using the answer of the last moment. @default false */
        fresh?: boolean;
    },
): Promise<{ dirs: string[]; stamp: string }> {
    const fs = await import("node:fs/promises"); const path = await import("node:path");
    const state = ((ctx.state as any).wireframer ??= {});
    const kept = state.library as { at: number; dirs: string[]; stamp: string } | undefined;
    if (kept && !opts.fresh && Date.now() - kept.at < 300) return { dirs: kept.dirs, stamp: kept.stamp };
    const registry = ctx.state.registry as any;
    const dirs = new Set<string>(), single = new Set<string>();
    // nested namespaces too (diagramer.sketch.*)
    const collect = (node: any, depth: number): void => { for (const fn of Object.values(node ?? {}) as any[]) if (typeof fn === "function") { if (fn.meta?.abs) dirs.add(path.dirname(fn.meta.abs)); } else if (fn && typeof fn === "object" && depth < 2) collect(fn, depth + 1); };
    for (const ns of ["w", "markdown", "diagramer", "diagrams", "svg"]) collect(registry[ns], 0);
    // …and what draws: this plugin's helpers, the loader and the worker. A drawing kept from before one of them
    // was edited is not current either.
    for (const name of ["board", "cards", "document"]) { const abs = registry.wireframer?.[name]?.meta?.abs; if (abs) single.add(abs); }
    single.add(path.join(import.meta.dir, "render.entry.ts"));
    const seen: Array<[string, number, number]> = [];
    for (const dir of [...dirs].sort()) {
        for (const name of (await fs.readdir(dir).catch(() => [] as string[])).sort()) {
            if (name.endsWith(".test.ts")) continue;
            const st = await fs.stat(path.join(dir, name)).catch(() => null);
            if (st?.isFile()) seen.push([path.join(dir, name), st.mtimeMs, st.size]);
        }
    }
    for (const abs of [...single].sort()) { const st = await fs.stat(abs).catch(() => null); if (st) seen.push([abs, st.mtimeMs, st.size]); }
    const answer = { dirs: [...dirs].sort(), stamp: Bun.hash(JSON.stringify(seen)).toString(36) };
    state.library = { at: Date.now(), ...answer };
    return answer;
}
