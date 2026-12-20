const ALLOWED_ENV_KEYS = new Set([
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "KIMI_API_KEY",
    "GROQ_API_KEY",
    "OPENROUTER_API_KEY",
]);

// POST /settings/env — save or clear a single provider API key (form fields: key, value, optional clear=1).
/** Handles the HTTP route env POST endpoint. */
export default async function (ctx: Context, _session: Session | null, opts: {
        /** Incoming HTTP request. */ req: Request;
        /** Route parameters captured from the request path. */ params: Record<string, string> }) {
    const form = await opts.req.formData();
    const rawKey = form.get("key");
    const rawValue = form.get("value");
    const rawClear = form.get("clear");
    const key = typeof rawKey === "string" ? rawKey : "";
    if (!key) return new Response("missing key", { status: 400 });
    if (!ALLOWED_ENV_KEYS.has(key)) return new Response("unsupported key", { status: 400 });
    const clearing = rawClear === "1";
    const value = clearing ? "" : (typeof rawValue === "string" ? rawValue.trim() : "");
    if (!clearing && !value) {
        return new Response(null, { status: 303, headers: { location: "/settings" } });
    }
    await ctx.fns.settings.saveEnv({ entries: { [key]: value } });
    return new Response(null, { status: 303, headers: { location: "/settings" } });
}
