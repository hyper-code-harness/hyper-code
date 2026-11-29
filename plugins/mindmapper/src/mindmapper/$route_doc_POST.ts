import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Creates a missing article for a branch from the map page: `{ map, doc, title }` JSON, CSRF-protected via the
 * x-csrf-token header. Writes `# <title>` into a new .md file next to the map (same path checks as the article
 * popup) and never overwrites an existing file (409).
 * @param opts.req Incoming HTTP request with `{ map, doc, title }` JSON.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Incoming HTTP request with `{ map, doc, title }` JSON. */ req: Request }) {
    const req = opts.req;
    if (!await ctx.fns.auth.verifyCsrf({ req, token: req.headers.get("x-csrf-token") ?? "" })) return Response.json({ error: "invalid csrf token" }, { status: 403 });
    let body: any;
    try { body = JSON.parse((await req.text()).slice(0, 10_000)); } catch { return Response.json({ error: "invalid json" }, { status: 400 }); }
    try {
        const map = await ctx.fns.mindmapper.file({ path: String(body?.map ?? "") });
        const f = await ctx.fns.mindmapper.file({ path: String(body?.doc ?? ""), kind: "doc", base: map.path });
        if (!/\.md$/i.test(f.path)) return Response.json({ error: "only .md articles are created here" }, { status: 400 });
        if (await Bun.file(f.path).exists()) return Response.json({ error: "the article already exists" }, { status: 409 });
        await mkdir(dirname(f.path), { recursive: true });
        const title = String(body?.title ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || f.rel;
        await Bun.write(f.path, `# ${title}\n\n`);
        return Response.json({ ok: true, rel: f.rel });
    } catch (e: any) {
        return Response.json({ error: String(e?.message ?? e) }, { status: 400 });
    }
}
