// Where a human reaches this Hyper. A link is read on another device as often
// as on this Mac, so a configured public address wins over localhost. The
// address is configuration of the environment, never guessed from a VPN.

/**
 * Returns the base URL (scheme, host, port; no trailing slash) under which people reach this Hyper.
 *
 * Order: BROWSER_LIVE_BASE_URL (set it to the public address when Hyper sits behind a proxy such as
 * Hyperlet), then H2_PUBLIC_URL (the configured address of the HTTPS listener), then
 * http://localhost:<http port>. Used to build live-view links.
 */
export default async function (ctx: Context, _session: Session | null, _opts: {} = {}): Promise<string> {
    if (ctx.env.BROWSER_LIVE_BASE_URL) return String(ctx.env.BROWSER_LIVE_BASE_URL).replace(/\/+$/, "");
    const h2 = (ctx.state as any).h2 as { publicUrl?: string | null } | undefined;
    if (h2?.publicUrl) return h2.publicUrl;
    const port = (ctx.state.procs.http.server as { port?: number } | undefined)?.port ?? 3000;
    return `http://localhost:${port}`;
}
