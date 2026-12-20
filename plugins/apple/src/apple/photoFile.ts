import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { extname, join } from "node:path";

const UUID_RE = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;

const DIRECT_MIME: Record<string, string> = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".thm": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
};

const CONVERTIBLE_EXT = new Set([".heic", ".heif", ".tif", ".tiff", ".bmp", ".dng"]);

/**
 * Resolves an Apple Photos asset UUID to a browser-renderable local image file path and MIME type.
 *
 * Looks inside the local Photos Library (`~/Pictures/Photos Library.photoslibrary`) for pre-rendered
 * JPEG derivatives (thumbnails, previews, video `.THM` posters) and originals. For `size: "full"`,
 * prefers full-size JPEG derivatives or originals, converting HEIC/TIFF originals to JPEG via macOS
 * `sips` into a local temp cache when needed. Strictly read-only on the Photos library.
 */
export default async function (_ctx: Context, _session: Session | null, opts: {
    /** Apple Photos asset UUID (standard 36-character hex UUID). */
    uuid: string;
    /** Requested resolution: `"thumb"` for fast grid previews, `"full"` for detailed viewing. @default "thumb" */
    size?: "thumb" | "full";
    /** Override Photos Library bundle path (mainly for tests). */
    libraryDir?: string;
    /** Override converted-JPEG cache directory (mainly for tests). */
    cacheDir?: string;
}): Promise<{ path: string; contentType: string; source: "derivative" | "original" | "converted" } | null> {
    const raw = String(opts.uuid ?? "").trim();
    if (!UUID_RE.test(raw)) return null;
    const uuid = raw.toUpperCase();
    const size = opts.size === "full" ? "full" : "thumb";
    const libDir = opts.libraryDir || join(homedir(), "Pictures", "Photos Library.photoslibrary");
    const bucket = uuid[0] ?? "0";

    const derivDir = join(libDir, "resources", "derivatives", bucket);
    const origDir = join(libDir, "originals", bucket);

    const listMatches = (dir: string): string[] => {
        if (!existsSync(dir)) return [];
        try {
            return readdirSync(dir).filter(f => f.toUpperCase().startsWith(uuid));
        } catch {
            return [];
        }
    };

    const derivFiles = listMatches(derivDir);
    const origFiles = listMatches(origDir);

    const pickDeriv = (preferLarge: boolean): string | null => {
        const order = preferLarge
            ? ["_1_102_o.jpeg", "_1_105_c.jpeg", ".thm"]
            : ["_1_105_c.jpeg", "_1_102_o.jpeg", ".thm"];
        for (const suffix of order) {
            const hit = derivFiles.find(f => f.toLowerCase().endsWith(suffix));
            if (hit) return join(derivDir, hit);
        }
        const anyImg = derivFiles.find(f => Boolean(DIRECT_MIME[extname(f).toLowerCase()]));
        return anyImg ? join(derivDir, anyImg) : null;
    };

    const pickDirectOriginal = (): { path: string; contentType: string } | null => {
        for (const f of origFiles) {
            const mime = DIRECT_MIME[extname(f).toLowerCase()];
            if (mime) return { path: join(origDir, f), contentType: mime };
        }
        return null;
    };

    const convertOriginal = async (maxDim: number): Promise<string | null> => {
        const hit = origFiles.find(f => CONVERTIBLE_EXT.has(extname(f).toLowerCase()));
        if (!hit) return null;
        const srcPath = join(origDir, hit);
        const cacheRoot = opts.cacheDir || join(tmpdir(), "hyper-apple-photo-cache");
        mkdirSync(cacheRoot, { recursive: true });
        const outPath = join(cacheRoot, `${uuid}_${maxDim}.jpg`);
        if (existsSync(outPath)) {
            try {
                if (statSync(outPath).size > 0) return outPath;
            } catch { /* re-convert */ }
        }
        try {
            const proc = Bun.spawn(["/usr/bin/sips", "-s", "format", "jpeg", "-s", "formatOptions", "85", "-Z", String(maxDim), srcPath, "--out", outPath], {
                stdout: "ignore",
                stderr: "ignore",
            });
            const code = await proc.exited;
            if (code === 0 && existsSync(outPath) && statSync(outPath).size > 0) return outPath;
        } catch { /* fallback below */ }
        return null;
    };

    if (size === "thumb") {
        const d = pickDeriv(false);
        if (d) return { path: d, contentType: DIRECT_MIME[extname(d).toLowerCase()] ?? "image/jpeg", source: "derivative" };
        const o = pickDirectOriginal();
        if (o) return { ...o, source: "original" };
        const conv = await convertOriginal(640);
        if (conv) return { path: conv, contentType: "image/jpeg", source: "converted" };
        return null;
    }

    // size === "full"
    const largeDeriv = derivFiles.find(f => f.toLowerCase().endsWith("_1_102_o.jpeg"));
    if (largeDeriv) return { path: join(derivDir, largeDeriv), contentType: "image/jpeg", source: "derivative" };
    const directOrig = pickDirectOriginal();
    if (directOrig) return { ...directOrig, source: "original" };
    const conv = await convertOriginal(2048);
    if (conv) return { path: conv, contentType: "image/jpeg", source: "converted" };
    const fallbackDeriv = pickDeriv(true);
    if (fallbackDeriv) return { path: fallbackDeriv, contentType: DIRECT_MIME[extname(fallbackDeriv).toLowerCase()] ?? "image/jpeg", source: "derivative" };
    return null;
}
