/**
 * Stops watching design folders for changes.
 *
 * Use when a design must not redraw itself any more, and before removing its folder. Without `file` every watcher of this server stops (the plugin does that when it is stopped).
 * @param opts.project Absolute root of the project containing the design; with `file`.
 * @param opts.file Project-relative design folder or its studio.json.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Absolute root of the project containing the design; with `file`. */
        project?: string;
        /** Project-relative design folder or its studio.json. */
        file?: string;
    },
): Promise<{ stopped: number }> {
    const path = await import("node:path");
    // each watcher's close also stops the sweep when it was the last one
    const watchers: Map<string, { close: () => void }> | undefined = (ctx.state as any).wireframer?.watchers;
    if (!watchers?.size) return { stopped: 0 };
    let only: string | null = null;
    if (opts.file) {
        if (!opts.project) throw new Error("Pass project with file");
        only = path.resolve(opts.project, opts.file.replace(/(^|\/)studio\.json$/, "") || ".");
    }
    let stopped = 0;
    for (const [folder, watcher] of [...watchers]) if (!only || folder === only) { watcher.close(); stopped++; }
    return { stopped };
}
