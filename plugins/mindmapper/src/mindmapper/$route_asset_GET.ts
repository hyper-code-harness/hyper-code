/**
 * Serves an image an article shows (`?path=` relative to the project root): .png, .jpg, .gif or .webp inside the
 * project only, no hidden files or code roots — the same checks as mindmapper.file with kind "image".
 * @param opts.req Incoming HTTP request with `?path=`.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Incoming HTTP request with `?path=`. */ req: Request }) {
    try {
        const f = await ctx.fns.mindmapper.file({ path: new URL(opts.req.url).searchParams.get("path") ?? "", kind: "image" });
        const file = Bun.file(f.path);
        if (!(await file.exists())) return new Response("not found", { status: 404 });
        return new Response(file, { headers: { "cache-control": "no-cache", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" } });
    } catch (e: any) {
        return new Response(String(e?.message ?? e), { status: 400 });
    }
}
