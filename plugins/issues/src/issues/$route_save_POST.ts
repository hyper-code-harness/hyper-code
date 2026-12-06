/**
 * POST /issues/save — the issue form (`issues.editor`): creates or changes the issue, stores dropped files, then
 * tells the page where to go next (event `issues-saved` with `href`, or `more` to keep the form for another issue).
 * @param opts.req Multipart request from the form.
 */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request }): Promise<Response> {
    if (!await ctx.fns.auth.verifyCsrf({ req: opts.req, token: opts.req.headers.get("x-csrf-token") ?? "" })) {
        return Response.json({ error: "invalid csrf token" }, { status: 403 });
    }
    try {
        const form = await opts.req.formData();
        const str = (k: string) => { const v = form.get(k); return typeof v === "string" ? v : ""; };
        const all = (k: string) => form.getAll(k).filter((v): v is string => typeof v === "string");
        const files = form.getAll("files").filter((v): v is File => v instanceof Blob && v.size > 0) as File[];
        const issue = await ctx.fns.issues.save({
            key: str("key") || undefined, project: str("project") || undefined,
            title: str("title"), body: str("body"), status: str("status") || undefined,
            priority: str("priority") === "" ? undefined : Number(str("priority")),
            assignees: all("assignees"), labels: all("labels"), due: str("due"),
            files, removeFiles: all("removeFiles"),
        });
        let host: { fn: string; params: Record<string, unknown> } | null = null;
        try { const h = JSON.parse(str("host") || "null"); if (h && ["issues.boardView", "issues.gridView"].includes(h.fn)) host = { fn: h.fn, params: h.params ?? {} }; } catch {}
        const href = host
            ? ctx.fns.rpc.url({ fn: host.fn, params: { ...host.params, open: issue.key } })
            : ctx.fns.rpc.url({ fn: "issues.issueView", params: { key: issue.key } });
        const more = !str("key") && str("more") === "1";
        const message = `${str("key") ? "Saved" : "Created"} ${issue.key} · ${issue.title}`;
        const ascii = (v: unknown) => JSON.stringify(v).replace(/[\u007f-\uffff]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
        return new Response(null, { status: 200, headers: { "HX-Trigger": ascii({ "issues-saved": { href, more, key: issue.key }, "hyper-toast": { message, level: "info" } }) } });
    } catch (e) {
        return ctx.fns.w.respond({ status: 200, toast: { message: String((e as Error)?.message ?? e).replace(/^issues[.\w]*: /, ""), level: "error" } });
    }
}
