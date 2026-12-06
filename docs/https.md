# HTTPS / HTTP/2

Hyper listens on two ports:

| Port | Protocol | Who uses it |
|------|----------|-------------|
| `PORT` (3010) | plain HTTP/1.1 | `hyper` CLI, `bun script/repl.ts`, browser extension, FRP tunnel |
| `H2_PORT` (3443) | HTTPS + HTTP/2 | browsers on this machine, or whatever the environment routes to it |

Why: over HTTP/1.1 Chrome allows 6 connections per origin and every visible tab
keeps one for live updates, so many tabs starve each other. HTTP/2 multiplexes
everything over one connection.

## Default: localhost only, nothing guessed

- A self-signed `localhost` certificate (`.runtime/tls/localhost.pem`); trust it once in the
  system keychain (or use mkcert) and open `https://localhost:3443`.
- No redirect. Hyper does not ask a VPN (Tailscale, hypermesh) for names or certificates:
  where Hyper stands and how browsers reach it is configuration of the environment.
- Loopback-only endpoints (`/procs/repl`, `/external/*`, sidebar bridge) are NOT
  reachable through 3443: the HTTPS listener marks requests as forwarded.

## Environments

- **Behind hypermesh** (`https://hyper.<tenant>.in.hn.hyper-mesh.xyz`): TLS and HTTP/2 end at
  the hub; the hyperlet proxies plain HTTP to the port published in the node intent. Hyper needs
  no certificate and no redirect: leave `H2_PUBLIC_URL` empty. Set `BROWSER_LIVE_BASE_URL` to
  the public address for live-view links.
- **Own certificate on this listener** (mkcert, a corporate CA, `tailscale cert`): point
  `H2_CERT`/`H2_KEY` at the PEM files, bind `H2_HOST` where that name resolves, and set
  `H2_PUBLIC_URL=https://<name>:3443` to send browsers from `http://` there.

## Switches (env, e.g. in the launchd plist or `.env`)

```
HYPER_HTTPS=off           # plain HTTP on PORT only
H2_PUBLIC_URL=https://…   # address browsers use for 3443; the redirect target (empty: no redirect)
HYPER_HTTPS_REDIRECT=off  # keep H2_PUBLIC_URL (live-view links) but do not redirect
H2_CERT=… H2_KEY=…        # PEM files of the environment's certificate
H2_PORT=3443              # HTTPS port
H2_HOST=127.0.0.1         # HTTPS bind address (default loopback)
HYPER_H2_HTTP1=off        # HTTP/2 only for ordinary requests (HTTP/1.1 ones get 505)
```

Only top-level page loads are redirected; htmx/fetch, SSE, the extension sidebar, the CLI
and proxied traffic stay on HTTP. A non-loopback `H2_PUBLIC_URL` with a loopback `H2_HOST`
logs `h2.public-url`: browsers would be sent to an address this listener does not bind.

## WebSockets always pass

Browsers open a WebSocket (live view, `/browser/live/socket`, any `$ws_` endpoint) over a
separate HTTP/1.1 connection: Hyper does not announce RFC 8441 WebSockets over HTTP/2, and
Bun cannot serve them. So the HTTPS port always offers `http/1.1` in ALPN, and an upgrade is
piped by `h2.wsProxy` to the plain server, whatever `HYPER_H2_HTTP1` says. That switch only
refuses ordinary HTTP/1.1 requests (status 505). Before this, `HYPER_H2_HTTP1=off` removed
HTTP/1.1 from ALPN, every WebSocket handshake failed, and live view only said "disconnected".

On start `h2.wsSelfCheck` sends one upgrade through the HTTPS port and logs `h2.ws-ok` or
`h2.ws-blocked` with the reason. Run it by hand when live view fails behind a proxy:
`await ctx.fns.h2.wsSelfCheck({ port: 3443 })` tells a broken HTTPS port from a proxy in front
that drops upgrades. The live view itself shows "WebSocket blocked: …" when the handshake never
opened, and the server's own error (e.g. "Chrome is not responding") when Chrome is the cause.
