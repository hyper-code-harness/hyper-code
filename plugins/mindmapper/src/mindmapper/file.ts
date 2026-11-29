import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { realpath } from "node:fs/promises";

/**
 * Resolves a mind map or article path inside the project and refuses anything that could escape it
 *
 * Use before reading or writing any mindmapper file. `path` is relative to the project root (or absolute inside it);
 * with `base` it is relative to that file's directory, which is how a branch's `doc` is resolved against its map.
 * The real path (symlinks followed; for a new file, its parent directory) must stay inside the project root, must not
 * pass through a dot-directory or a scanned code root (`src`, `.hyper`), and must end in `.mindmap.ts` for maps or
 * `.md`/`.html`/`.htm` for articles, `.png`/`.jpg`/`.gif`/`.webp` for images shown in articles. A `#fragment` is split off and returned separately.
 * @param opts.path Path of the map or article.
 * @param opts.kind What the path must be: a map, an article or an image. @default map
 * @param opts.base Map file the path is relative to (absolute, as returned by an earlier call).
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Path of the map or article, e.g. docs/hyper.mindmap.ts or architecture.md#queue. */
    path: string;
    /** What the path must be: a map (`.mindmap.ts`), an article (`.md`, `.html`) or an image an article shows (`.png`, `.jpg`, `.gif`, `.webp`). @default map */
    kind?: "map" | "doc" | "image";
    /** Absolute map file the path is relative to; omitted means relative to the project root. */
    base?: string;
}): Promise<{ path: string; rel: string; fragment: string }> {
    const kind = opts.kind ?? "map";
    const raw = String(opts.path ?? "").trim();
    const hash = raw.indexOf("#");
    const clean = hash >= 0 ? raw.slice(0, hash) : raw, fragment = hash >= 0 ? raw.slice(hash + 1) : "";
    if (!clean || clean.length > 400 || /[\u0000-\u001f]/.test(clean)) throw new Error(`mindmapper: invalid path "${raw}"`);
    const rules = { map: [/\.mindmap\.ts$/, "a map must end in .mindmap.ts"], doc: [/\.(md|html?)$/i, "an article must be .md or .html"], image: [/\.(png|jpe?g|gif|webp)$/i, "an image must be .png, .jpg, .gif or .webp"] } as const;
    if (!rules[kind][0].test(clean)) throw new Error(`mindmapper: ${rules[kind][1]}: "${clean}"`);
    const root = await realpath(ctx.fns.procs.project.projectRoot({}));
    const abs = isAbsolute(clean) ? resolve(clean) : resolve(opts.base ? dirname(opts.base) : root, clean);
    // Follow symlinks: the file itself when it exists, otherwise its nearest existing parent.
    let real: string;
    try { real = await realpath(abs); }
    catch {
        let dir = dirname(abs), tail = abs.slice(dir.length);
        for (;;) { try { real = (await realpath(dir)) + tail; break; } catch { const up = dirname(dir); if (up === dir) throw new Error("mindmapper: no such directory"); tail = dir.slice(up.length) + tail; dir = up; } }
    }
    const rel = relative(root, real);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error(`mindmapper: "${clean}" is outside the project`);
    const parts = rel.split(sep);
    if (parts.some(p => p.startsWith("."))) throw new Error(`mindmapper: "${clean}" goes through a hidden file or directory`);
    if (parts.slice(0, -1).some(p => p === "src" || p === "node_modules")) throw new Error(`mindmapper: "${clean}" is inside a code root (src, node_modules); keep maps and articles with the docs`);
    return { path: real, rel, fragment };
}
