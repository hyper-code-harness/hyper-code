/**
 * Keeps the open tabs of a design up to date: when a board, a part, design.css or studio.json changes — or a widget of the library the boards are drawn with — the tabs are drawn again.
 *
 * Called when a Wireframer tab draws itself, so a design is watched for as long as someone has it open; calling it again for the same folder does nothing. The watcher compares the digest of the sources (wireframer.document), so a save that changes nothing redraws nothing. It stops by itself when the last tab of the design is closed, and wireframer.unwatch stops it at once.
 * @param opts.project Absolute root of the project containing the design.
 * @param opts.file Project-relative design folder or its studio.json.
 * @param opts.digest Digest of the drawing the tab shows (Design.digest): a change made before the watcher was listening is then noticed at once.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Absolute root of the project containing the design. */
        project: string;
        /** Project-relative design folder or its studio.json. */
        file: string;
        /** Digest of the drawing the tab shows (Design.digest): a change made before the watcher was listening is then noticed at once. */
        digest?: string;
    },
): Promise<{ folder: string; watching: boolean; started: boolean }> {
    const fs = await import("node:fs"); const path = await import("node:path");
    const doc = await ctx.fns.wireframer.document({ project: opts.project, file: opts.file });
    const folder = path.resolve(opts.project, doc.folder);
    const state = ((ctx.state as any).wireframer ??= {});
    const watchers: Map<string, { close: () => void; check: () => Promise<void>; digest: string }> = (state.watchers ??= new Map());
    const known = watchers.get(folder);
    if (known) return { folder: doc.folder, watching: true, started: false };
    const manifest = doc.files[0]!.path;
    let timer: ReturnType<typeof setTimeout> | null = null, busy = false, again = false;
    // What the design names outside its folder (studio.json kits and styles) is watched too, and anew when the
    // manifest names other folders.
    let outside: Array<{ close: () => void }> = [], outsideDirs = "";
    const follow = (design: types.wireframer.Design) => {
        const dirs = [...new Set([...design.kits.map(k => k.dir), ...design.styles.map(s => path.dirname(s.path))])].sort();
        if (dirs.join("\n") === outsideDirs) return;
        for (const other of outside) other.close();
        outside = []; outsideDirs = dirs.join("\n");
        for (const dir of dirs) { try { const w = fs.watch(dir, changed); w.on("error", () => {}); outside.push(w); } catch {} }
    };
    const entry = {
        digest: opts.digest ?? doc.digest,
        check: () => check(),
        close: () => { if (timer) clearTimeout(timer); watcher.close(); for (const other of [...library, ...outside]) other.close(); watchers.delete(folder); if (!watchers.size && state.sweep) { clearInterval(state.sweep); state.sweep = null; } },
    };
    const check = async (): Promise<void> => {
        if (busy) { again = true; return; }
        busy = true;
        try {
            const tabs = (await ctx.fns.procs.db.select({ sql: "SELECT id, agent_id FROM canvas_items WHERE kind = 'wireframer.design' AND closed_at IS NULL AND payload->>'project' = ? AND payload->>'file' = ?", params: [opts.project, manifest] })) as Array<{ id: number | string; agent_id: string }>;
            // nobody looks at this design any more
            if (!tabs.length) { entry.close(); return; }
            // A manifest that is broken while it is being typed is not a change to show; the next save is.
            const now = await ctx.fns.wireframer.document({ project: opts.project, file: manifest }).catch(() => null);
            if (!now || watchers.get(folder) !== entry) return;
            follow(now);
            if (now.digest === entry.digest) return;
            entry.digest = now.digest;
            for (const tab of tabs) await ctx.fns.canvas.refresh({ agentId: tab.agent_id, itemId: Number(tab.id) }).catch(() => null);
        } catch (error: any) {
            ctx.fns.procs.log.warn({ event: "wireframer.watch.failed", msg: String(error?.message ?? error), folder: doc.folder });
        } finally {
            busy = false;
            if (again) { again = false; void check(); }
        }
    };
    // Editors save in several steps (a temp file, a rename): one look after the folder has been quiet for a moment.
    const changed = () => { if (timer) clearTimeout(timer); timer = setTimeout(() => { timer = null; void check(); }, 120); };
    const watcher = fs.watch(folder, { recursive: true }, changed);
    // The folders of the widget library: a change there makes the library's stamp stale at once.
    const library: Array<{ close: () => void }> = [];
    for (const dir of (await ctx.fns.wireframer.library({})).dirs) {
        try { const w = fs.watch(dir, () => { delete state.library; changed(); }); w.on("error", () => {}); library.push(w); } catch {}
    }
    watcher.on("error", () => entry.close());
    follow(doc);
    watchers.set(folder, entry);
    // A design whose last tab was closed gets no more file events to notice it by: one slow sweep for all watchers.
    state.sweep ??= setInterval(() => { for (const each of [...watchers.values()]) void each.check?.().catch(() => null); }, 60_000);
    state.sweep.unref?.();
    // What was saved between the drawing and this moment.
    if (opts.digest && opts.digest !== doc.digest) void check();
    return { folder: doc.folder, watching: true, started: true };
}
