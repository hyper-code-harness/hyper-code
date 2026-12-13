// Hot-rescan plugins. `name` is accepted as the public API shape; the scanner
// currently rebuilds the registry as one consistent composition.
/**
 * Rescans and hot-reloads every mounted plugin and runtime module
 *
 * Use after adding, removing or restructuring plugin files, or where no file watcher runs. An ordinary saved function needs no call: the watcher reloads it. The whole registry is remounted (name does not narrow it yet); stylesheets are recompiled only when the change made them stale.
 * @param opts.name Runtime, plugin, or tool name; accepted for the public API shape, does not narrow the reload.
 */
export default async function (ctx: Context, _session: Session | null, _opts: { /** Runtime, plugin, or tool name. */ name?: string } = {}) {
    const modules = await ctx.fns.procs.modules.reload({});
    return modules.filter((module: any) => module.plugin);
}
