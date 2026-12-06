/**
 * Reads a posted issues form after checking the CSRF token: plain fields as strings, repeated fields as arrays
 *
 * Throws a 403 Response when the token is missing or wrong, so a route can `return` the error as is.
 * @param opts.req Incoming POST request.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Incoming POST request. */
    req: Request;
}): Promise<Record<string, string | string[]>> {
    if (!await ctx.fns.auth.verifyCsrf({ req: opts.req, token: opts.req.headers.get("x-csrf-token") ?? "" })) {
        throw Response.json({ error: "invalid csrf token" }, { status: 403 });
    }
    const form = await opts.req.formData();
    const out: Record<string, string | string[]> = {};
    for (const [k, v] of form.entries()) {
        if (typeof v !== "string" || k === "_csrf") continue;
        const prev = out[k];
        out[k] = prev === undefined ? v : Array.isArray(prev) ? [...prev, v] : [prev, v];
    }
    return out;
}
