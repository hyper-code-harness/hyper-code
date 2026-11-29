import { dirname, posix, relative, resolve, sep } from "node:path";

/**
 * Reads the article of a mind map branch and renders it as safe, passive HTML
 *
 * Use to show or read the `doc` of a branch: the path is resolved relative to the map file and must stay inside the
 * project (.md/.html only, no hidden files, no code roots). Markdown is rendered without fence renderers (no
 * diagrams, no eval blocks) and both Markdown and HTML pass through agent.sanitizeHtmlBody, so an article can never
 * run code. After sanitizing, relative links to other .md/.html files become `#mm-doc=<path relative to the map>`
 * (the map page opens them in the same popup) and relative images become `/mindmapper/asset?path=…` (served only
 * from inside the project). External links open in a new tab.
 * @param opts.map Map file the article belongs to, e.g. docs/hyper.mindmap.ts.
 * @param opts.doc The branch's `doc` value, e.g. architecture.md#queue.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Map file the article belongs to, e.g. docs/hyper.mindmap.ts. */
    map: string;
    /** The branch's `doc` value, relative to the map file, e.g. architecture.md#queue. */
    doc: string;
}): Promise<{ path: string; rel: string; fragment: string; format: "md" | "html"; exists: boolean; text: string; html: string }> {
    const map = await ctx.fns.mindmapper.file({ path: opts.map });
    const f = await ctx.fns.mindmapper.file({ path: opts.doc, kind: "doc", base: map.path });
    const format = /\.md$/i.test(f.path) ? "md" : "html";
    const file = Bun.file(f.path);
    if (!(await file.exists())) return { ...f, format, exists: false, text: "", html: "" };
    const text = await file.text();
    const raw = format === "md" ? Bun.markdown.html(text.replace(/^---\n[\s\S]*?\n---\n/, "")) : text;
    let html = ctx.fns.agent.sanitizeHtmlBody({ html: raw });
    const root = f.path.slice(0, f.path.length - f.rel.length);
    const toPosix = (p: string) => p.split(sep).join("/");
    const local = (url: string) => !/^[a-z][a-z0-9+.-]*:|^\/\/|^#|^\//i.test(url);
    const decode = (v: string) => v.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    html = html.replace(/<a\b([^>]*?)\shref="([^"]*)"/g, (all, pre: string, href: string) => {
        const url = decode(href);
        if (!local(url)) return /^https?:/i.test(url) ? `<a${pre} target="_blank" href="${href}"` : all;
        const [p, frag = ""] = url.split("#");
        if (!/\.(md|html?)$/i.test(p!)) return `<a${pre}`;
        const target = toPosix(relative(dirname(map.path), resolve(dirname(f.path), decodeURIComponent(p!))));
        return `<a${pre} href="#mm-doc=${encodeURIComponent(target + (frag ? "#" + frag : ""))}"`;
    });
    html = html.replace(/<img\b([^>]*?)\ssrc="([^"]*)"/g, (all, pre: string, src: string) => {
        const url = decode(src);
        if (!local(url)) return all;
        const target = toPosix(relative(root, resolve(dirname(f.path), decodeURIComponent(url.split(/[?#]/)[0]!))));
        if (target.startsWith("..") || posix.isAbsolute(target)) return `<img${pre}`;
        return `<img${pre} src="/mindmapper/asset?path=${encodeURIComponent(target)}"`;
    });
    return { ...f, format, exists: true, text, html };
}
