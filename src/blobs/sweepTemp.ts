/**
 * Deletes temporary blobs older than 7 days and reports what it removed
 *
 * Works only inside blobs.tempRoot, on plain files named by blobs.put that lie directly in an agent's folder there.
 * Links are never followed, deeper folders are not entered, and nothing outside that folder can be named: there are deliberately no
 * options — no folder, no age, no clock — so any call does only what the live server would do by itself. An agent's
 * folder that stayed empty for the same 7 days is removed too. blobs.put starts this after a temporary file, at most
 * once in six hours; the age of a file is its modification time.
 */
export default async function (ctx: Context, _session: Session | null, _opts: {}): Promise<{ root: string; removed: number; bytes: number; kept: number }> {
    const { lstat, readdir, realpath, rmdir, unlink } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const root = await ctx.fns.blobs.tempRoot({});
    const report = { root, removed: 0, bytes: 0, kept: 0 };
    const top = await lstat(root).catch(() => null);
    if (!top) return report;
    // lstat does not follow: a link put in place of the folder is not a folder here.
    if (!top.isDirectory()) throw new Error("blobs.sweepTemp: the temporary folder is not a plain folder");
    const real = await realpath(root);
    const before = Date.now() - 7 * 24 * 3600_000;
    for (const folder of await readdir(root, { withFileTypes: true })) {
        if (!folder.isDirectory()) continue;
        const dir = join(root, folder.name);
        // Replaced by a link since it was listed: its files are somewhere else.
        if (await realpath(dir).catch(() => "") !== join(real, folder.name)) continue;
        let left = 0;
        for (const entry of await readdir(dir, { withFileTypes: true })) {
            const path = join(dir, entry.name);
            // Only names blobs.put gives (and its unfinished copies): a file somebody put here by hand is not ours to delete.
            const ours = /^\d{4}-\d{2}-\d{2}-\d{4}-.+-[0-9a-f]{8,64}\.[a-z0-9]{1,10}$/.test(entry.name) || /^\.[0-9a-f-]{36}\.tmp$/.test(entry.name);
            const info = ours && entry.isFile() ? await lstat(path).catch(() => null) : null;
            if (!info?.isFile() || info.mtimeMs > before) { left++; continue; }
            try { await unlink(path); report.removed++; report.bytes += info.size; }
            catch (error: any) { if (error?.code !== "ENOENT") left++; }
        }
        report.kept += left;
        // Removing a file makes the folder new again, so an emptied folder goes a week later; rmdir takes only an empty one.
        if (!left && ((await lstat(dir).catch(() => null))?.mtimeMs ?? Infinity) <= before) await rmdir(dir).catch(() => {});
    }
    return report;
}
