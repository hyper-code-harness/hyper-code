/**
 * Lists the files attached to an issue, newest first, with the addresses to open and preview them
 *
 * The files live in `<hyper home>/issues/<KEY>/` (`issues.attachmentDir`); `href` opens one as a canvas tab
 * (`files.page`), `raw` serves its bytes (image thumbnails).
 * @param opts.key Visible issue key such as `HYP-42`.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Visible issue key such as `HYP-42`. */
    key: string;
}): Promise<Array<{ name: string; path: string; size: number; mime: string; image: boolean; modifiedAt: string; href: string; raw: string }>> {
    const { readdir, stat } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const dir = await ctx.fns.issues.attachmentDir({ key: opts.key });
    let names: string[];
    try { names = await readdir(dir); } catch { return []; }
    const out = [];
    for (const name of names) {
        if (name.startsWith(".")) continue;
        const path = join(dir, name);
        const st = await stat(path).catch(() => null);
        if (!st?.isFile()) continue;
        const mime = Bun.file(path).type.split(";")[0] || "application/octet-stream";
        out.push({
            name, path, size: st.size, mime, image: mime.startsWith("image/"), modifiedAt: st.mtime.toISOString(),
            href: ctx.fns.rpc.url({ fn: "files.page", params: { path } }),
            raw: `/files/raw?path=${encodeURIComponent(path)}`,
        });
    }
    return out.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || a.name.localeCompare(b.name));
}
