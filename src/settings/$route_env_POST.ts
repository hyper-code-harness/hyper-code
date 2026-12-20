// POST /settings/env — save or clear a single env key (form fields: key, value, optional clear=1).
/** Handles the HTTP route env POST endpoint. */
export default async function (ctx: Context, _session: Session | null, opts: {
        /** Incoming HTTP request. */ req: Request;
        /** Route parameters captured from the request path. */ params: Record<string, string> }) {
    const form = await opts.req.formData();
    const rawKey = form.get("key");
    const rawValue = form.get("value");
    const rawClear = form.get("clear");
    const key = typeof rawKey === "string" ? rawKey : "";
    const value = rawClear === "1" ? "" : (typeof rawValue === "string" ? rawValue : "");
    if (!key) return new Response("missing key", { status: 400 });
    await ctx.fns.settings.saveEnv({ entries: { [key]: value } });
    return new Response(null, { status: 303, headers: { location: "/settings" } });
}
