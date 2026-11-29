/**
 * Reads the article of a mind map branch and renders it as safe, passive HTML
 *
 * Use to show or read the `doc` of a branch: the path is resolved relative to the map file and must stay inside the
 * project (.md/.html only, no hidden files, no code roots). Markdown is rendered without fence renderers (no
 * diagrams, no eval blocks) and both Markdown and HTML pass through agent.sanitizeHtmlBody, so an article can never
 * run code. Relative images are dropped by the sanitizer; links stay.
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
    return { ...f, format, exists: true, text, html: ctx.fns.agent.sanitizeHtmlBody({ html: raw }) };
}
