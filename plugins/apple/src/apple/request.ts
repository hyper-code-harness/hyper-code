/**
 * Calls one read-only apple-bridge endpoint on loopback and returns its parsed JSON.
 *
 * Low-level transport for every apple.* function: base URL from the apple.baseUrl setting
 * (default http://127.0.0.1:47823), bearer token from secret://apple/bridge-token, GET only.
 * Errors carry the source status the bridge reports — `no-fda` (Full Disk Access not granted
 * to ~/.hyper/bin/apple-bridge), `not-used`, `not-available` — so callers can tell why data is missing.
 * Use the specific apple.* functions when one exists.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Endpoint path, e.g. "/health" or "/messages/recent". */
    path: string;
    /** Query parameters; undefined and empty values are dropped. */
    query?: Record<string, string | number | boolean | undefined | null>;
    /** Request timeout in milliseconds. @default 30000 @minimum 1000 @maximum 120000 */
    timeoutMs?: number;
}): Promise<Record<string, any>> {
    if (!/^\/[a-z0-9/]*$/.test(opts.path)) throw new Error("apple.request: bad path");
    const fallback = "http://127.0.0.1:47823";
    const base = String((await ctx.fns.settings.getString({ module: "apple", scopeType: "global", key: "baseUrl", fallback })) || fallback).replace(/\/+$/, "");
    const token = await ctx.fns.secrets.get({ ref: "secret://apple/bridge-token" }).catch(() => null);
    if (!token) throw new Error("apple: the bridge token secret is not set");
    const url = new URL(base + opts.path);
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    let res: Response;
    try {
        res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(Math.max(1000, Math.min(opts.timeoutMs ?? 30_000, 120_000))) });
    } catch {
        throw new Error("apple: apple-bridge is not reachable — check ctx.fns.hyperd.status and start the apple-bridge unit");
    }
    const text = await res.text();
    let body: any = null;
    try { body = JSON.parse(text); } catch { /* non-JSON */ }
    if (!res.ok) {
        const status = body?.status ? ` [${body.status}]` : "";
        const hint = body?.status === "no-fda" ? " — grant Full Disk Access to ~/.hyper/bin/apple-bridge and restart the unit" : "";
        throw new Error(`apple ${opts.path}: HTTP ${res.status}${status} ${body?.error ?? text.slice(0, 200)}${hint}`);
    }
    return body ?? {};
}
