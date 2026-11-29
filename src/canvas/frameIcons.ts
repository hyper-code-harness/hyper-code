import { resolve } from "node:path";

/**
 * Returns the icon styles a sandboxed canvas frame needs: the Phosphor font inlined, and only the icons the page names
 *
 * A sandboxed canvas frame has an opaque origin and no cookie, so it cannot load /ui/vendor/phosphor.css or its font; widgets in it (w.icon, buttons, list rows) would draw empty boxes. This reads the cached vendor files and returns a small sheet for the `ph-<name>` classes found in the given text, or an empty string when the page uses no icons or the vendor files were never fetched.
 * @param opts.text The page and its data as text; scanned for `ph-<name>` classes.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** The page and its data as text; scanned for `ph-<name>` classes. */
    text: string;
}): Promise<string> {
    const names = new Set([...String(opts.text ?? "").matchAll(/\bph-([a-z0-9]+(?:-[a-z0-9]+)*)/g)].map(m => m[1]!));
    if (!names.size) return "";
    const dir = resolve(await ctx.fns.procs.project.runtimeDir({}), "vendor");
    const sheet = Bun.file(resolve(dir, "phosphor.css")), font = Bun.file(resolve(dir, "phosphor.woff2"));
    const stamp = await Promise.all([sheet.stat(), font.stat()]).then(s => s.map(x => x.mtimeMs).join("|"), () => "");
    if (!stamp) {
        // The app page fetches them on its first load (GET /ui/vendor/:name); until then a frame has no icons.
        ctx.fns.procs.log.warn({ event: "canvas.frameIcons.missing", msg: "phosphor vendor files are not cached yet" });
        return "";
    }
    const state = ((ctx.state as any).canvas ??= {}) as { frameIcons?: { stamp: string; base: string; rules: Map<string, string> } };
    if (state.frameIcons?.stamp !== stamp) {
        const css = await sheet.text();
        const rules = new Map<string, string>();
        for (const m of css.matchAll(/\.ph\.ph-([a-z0-9-]+):before\s*\{\s*content:\s*"([^"]+)";?\s*\}/g)) rules.set(m[1]!, m[2]!);
        const face = `@font-face{font-family:"Phosphor";src:url(data:font/woff2;base64,${Buffer.from(await font.arrayBuffer()).toString("base64")}) format("woff2");font-weight:normal;font-style:normal;font-display:block}`;
        state.frameIcons = { stamp, base: face + (css.match(/\.ph\s*\{[^}]*\}/)?.[0] ?? ""), rules };
    }
    const cache = state.frameIcons!;
    const used = [...names].filter(name => cache.rules.has(name));
    if (!used.length) return "";
    return cache.base + used.map(name => `.ph.ph-${name}:before{content:"${cache.rules.get(name)}"}`).join("");
}
