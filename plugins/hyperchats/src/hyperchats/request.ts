/**
 * Sends one bounded request to a configured remote Hyper's chat API through the hypermesh hub.
 *
 * Internal transport for the hyperchats functions. Only peers listed in hyperchats.peers or in the hypermesh catalog
 * (hyperchats.hypers, access granted) are reachable, only
 * HTTPS origins on hn.hyper-mesh.xyz (or numeric loopback for tests), only /api/mobile/v1/ paths. Identity is
 * the hub's: it signs who you are on hypermesh and the remote Hyper accepts you only if you are its user; this
 * function never sends cookies or tokens. Writes a content-free audit line (peer, method, path, status).
 * @param opts.peer Peer name: from hyperchats.peers or a Hyper name from hyperchats.hypers.
 * @param opts.path API path under /api/mobile/v1/, with query string.
 * @param opts.method HTTP method. @default "GET"
 * @param opts.body JSON body for POST.
 * @param opts.headers Extra request headers (e.g. Idempotency-Key).
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Peer name: from hyperchats.peers or a Hyper name from hyperchats.hypers. */
        peer: string;
        /** API path under /api/mobile/v1/, with query string. */
        path: string;
        /** HTTP method. @default "GET" */
        method?: "GET" | "POST";
        /** JSON body for POST. */
        body?: Record<string, unknown>;
        /** Extra request headers (e.g. Idempotency-Key). */
        headers?: Record<string, string>;
    },
): Promise<any> {
    const peers = (await ctx.fns.settings.get({ module: "hyperchats", scopeType: "global", key: "peers" })) as types.hyperchats.Peer[] | null;
    let peer: types.hyperchats.Peer | undefined = (Array.isArray(peers) ? peers : []).find(p => p?.name === opts.peer);
    if (!peer) {
        const hyper = (await ctx.fns.hyperchats.hypers({}).catch(() => [] as types.hyperchats.Hyper[])).find(h => h.access === "granted" && (h.name === opts.peer || h.id === opts.peer));
        if (hyper) peer = { name: hyper.name, url: hyper.url };
    }
    if (!peer) throw new Error(`hyperchats: unknown peer "${opts.peer}" — not in hyperchats.peers nor among your Hypers on hypermesh (hyperchats.hypers)`);
    let origin: URL;
    try { origin = new URL(peer.url); } catch { throw new Error(`hyperchats: peer "${peer.name}" has an invalid url`); }
    const loopback = origin.protocol === "http:" && (origin.hostname === "127.0.0.1" || origin.hostname === "[::1]");
    if (!loopback && !(origin.protocol === "https:" && /(^|\.)hn\.hyper-mesh\.xyz$/.test(origin.hostname))) throw new Error(`hyperchats: peer "${peer.name}" must be an https hypermesh address`);
    if (origin.pathname !== "/" || origin.search || origin.username) throw new Error(`hyperchats: peer "${peer.name}" url must be a bare origin`);
    if (!opts.path.startsWith("/api/mobile/v1/") || opts.path.includes("..")) throw new Error("hyperchats: path outside the chat API");
    const method = opts.method ?? "GET";
    const started = Date.now();
    let res: Response;
    try {
        res = await fetch(origin.origin + opts.path, {
            method, redirect: "manual", signal: AbortSignal.timeout(20_000),
            headers: { accept: "application/json", ...(opts.body ? { "content-type": "application/json" } : {}), ...(opts.headers ?? {}) },
            ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
        });
    } catch (e) {
        ctx.fns.procs.log.warn({ event: "hyperchats.request", peer: peer.name, method, path: opts.path.split("?")[0], status: 0, ms: Date.now() - started });
        throw new Error(`hyperchats: ${peer.name} is unreachable (${(e as Error).name})`);
    }
    ctx.fns.procs.log.info({ event: "hyperchats.request", peer: peer.name, method, path: opts.path.split("?")[0], status: res.status, ms: Date.now() - started });
    const text = await res.text();
    if (text.length > 4_000_000) throw new Error("hyperchats: response too large");
    let body: any = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    if (res.status === 401 || res.status === 303 || res.status === 302) throw new Error(`hyperchats: ${peer.name} did not let you in — you are not a user of that Hyper, or the hub did not vouch for this device`);
    if (res.status === 403) throw new Error(`hyperchats: ${peer.name} refused: ${String(body?.message ?? body?.error ?? "forbidden").slice(0, 200)}`);
    if (res.status === 400) throw new Error(`hyperchats: ${peer.name}: ${String(body?.message ?? body?.error ?? "bad request").slice(0, 500)}`);
    if (res.status === 404) throw new Error(`hyperchats: not found on ${peer.name}`);
    if (!res.ok || body === null) throw new Error(`hyperchats: ${peer.name} answered ${res.status}${body?.message ? `: ${String(body.message).slice(0, 200)}` : ""}`);
    return body;
}
