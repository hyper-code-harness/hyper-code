/**
 * POST /issues/:key/attach — files dropped on the issue view: stored in the issue's folder (issues.attach).
 * @param opts.req Multipart request with `files`.
 * @param opts.params Route params with key.
 */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request; params: Record<string, string> }): Promise<Response> {
    if (!await ctx.fns.auth.verifyCsrf({ req: opts.req, token: opts.req.headers.get("x-csrf-token") ?? "" })) return Response.json({ error: "invalid csrf token" }, { status: 403 });
    try {
        const form = await opts.req.formData();
        const remove = form.getAll("removeFiles").filter((v): v is string => typeof v === "string");
        if (remove.length) await ctx.fns.issues.detach({ key: opts.params.key!, names: remove });
        const files = form.getAll("files").filter((v): v is File => v instanceof Blob && v.size > 0) as File[];
        if (files.length) await ctx.fns.issues.attach({ key: opts.params.key!, files });
        return new Response(null, { status: 204 });
    } catch (e) {
        return ctx.fns.w.respond({ status: 200, toast: { message: String((e as Error)?.message ?? e).replace(/^issues[.\w]*: /, ""), level: "error" } });
    }
}
