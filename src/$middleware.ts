// Global application middleware: user sign-in gate plus current-screen tracking.
// Sign-in is required once a user has a password (DESIGN §34). A lone user without one keeps
// today's open local behavior but is still attached to the session, so authorship is recorded.
export default async function (ctx: Context, session: Session | null, opts: { req: Request }): Promise<Response | void> {
    const url = new URL(opts.req.url);
    // Liveness for the supervisor (hyperd health): answered here, before any guard, session or database, so it
    // measures only whether the event loop answers. It says nothing but "ok".
    if (url.pathname === "/health/live" && (opts.req.method === "GET" || opts.req.method === "HEAD")) {
        return new Response(opts.req.method === "HEAD" ? null : "ok", { headers: { "content-type": "text/plain", "cache-control": "no-store" } });
    }
    // Private ingress resolver must never enter ordinary sign-in/redirect/owner assertion paths.
    if (url.pathname === "/auth/local-ingress/session") return ctx.fns.auth.localIngressSession({ req: opts.req });
    const rejected = await ctx.fns.http.guardRequest({ req: opts.req });
    if (rejected) return rejected;
    // Browsers opening a page over plain HTTP go to the HTTPS/HTTP2 address.
    // Setup is intentionally available only on direct loopback HTTP, not the HTTPS proxy.
    const toHttps = "/" + url.pathname.split("/").filter(Boolean).join("/") === "/auth/setup" ? undefined : ctx.fns.h2.redirect({ req: opts.req });
    if (toHttps) return toHttps;
    // Dedicated bridge owns its narrow authentication. Its bearer is never a UI/REPL credential.
    if (url.pathname.startsWith('/sidebar/api/')) return ctx.fns.sidebar.bridge({ req: opts.req });
    if (url.pathname.startsWith('/sidebar/approve/')) return ctx.fns.sidebar.approval({ req: opts.req });
    const publicPath = url.pathname === "/auth/login" || url.pathname === "/auth/logout" || url.pathname === "/auth/setup" || url.pathname === "/auth/google" || url.pathname === "/auth/google/callback" || url.pathname === "/auth/oidc" || url.pathname === "/auth/oidc/callback" || url.pathname === "/auth/mobile/exchange" || url.pathname === "/favicon.ico";
    // /procs/repl, /jobs/eval, /external/* and /node/v1/* check loopback + their own scoped tokens.
    // /li/ext/* is the LinkedIn extension's API: it has no session cookie and checks its own device Bearer token.
    const infrastructurePath = url.pathname === "/procs/repl" || url.pathname === "/jobs/eval" || url.pathname.startsWith("/external/") || url.pathname.startsWith("/node/v1/") || url.pathname.startsWith("/li/ext/");
    const who = publicPath || infrastructurePath ? null : await ctx.fns.auth.currentUser({ req: opts.req });
    if (session && who?.user) (session as any).user = who.user;
    if (session && who?.setCookie) (session as any).setCookie = who.setCookie;
    if (who?.required) {
    if (url.pathname.startsWith('/sidebar/draft/')) return ctx.fns.sidebar.draft({ req: opts.req });
        {
            const user = who.user;
            if (!user && !who.legacy) {
                // A page loading inside a frame (canvas tab) signs in from the top window, never inside the frame.
                const dest = opts.req.headers.get("sec-fetch-dest");
                if (opts.req.method === "GET" && (dest === "iframe" || dest === "frame")) return ctx.fns.auth.frameSignIn({ req: opts.req });
                const wantsHTML = (opts.req.headers.get("accept") ?? "").includes("text/html") && opts.req.method === "GET";
                if (wantsHTML) return new Response(null, { status: 303, headers: { location: `/auth/login?next=${encodeURIComponent(url.pathname + url.search)}`, "cache-control": "no-store" } });
                return Response.json({ error: "unauthorized", message: "Authentication required" }, { status: 401, headers: { "cache-control": "no-store" } });
            }
        }
    }

    if (opts.req.method !== "GET") return;
    const agent = /^\/(?:a|agent)\/([A-Za-z0-9_-]+)/.exec(url.pathname)?.[1];
    if (!agent || agent === "new") return;
    const state = ((ctx.state as any).screen ??= { nextId: 1, pending: new Map() });
    state.here = { url: url.pathname + url.search, agentId: agent, at: new Date().toISOString() };
}
