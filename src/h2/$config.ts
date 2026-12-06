// HTTPS + HTTP/2 front door next to the plain HTTP port (see docs/https.md).
//   HYPER_HTTPS=off          old behaviour: plain HTTP on PORT only
//   HYPER_HTTPS_REDIRECT=off keep H2_PUBLIC_URL, but do not send browsers from http:// to it
//   H2_PUBLIC_URL            address browsers use for this listener (https://host:port); the redirect target.
//                            Empty (default): no redirect. Hyper never derives it from a VPN.
//   H2_CERT / H2_KEY         PEM files of the environment's certificate; empty: self-signed localhost
//   H2_PORT                  HTTPS port (default 3443)
//   H2_HOST                  HTTPS bind address (default 127.0.0.1)
//   HYPER_H2_HTTP1=off       HTTP/2 only for ordinary requests (HTTP/1.1 ones get 505);
//                            WebSocket upgrades over HTTP/1.1 are always accepted
export default {
    enabled: { type: "string", default: "on", env: "HYPER_HTTPS" },
    redirect: { type: "string", default: "on", env: "HYPER_HTTPS_REDIRECT" },
    port: { type: "integer", default: 3443, env: "H2_PORT" },
    host: { type: "string", default: "127.0.0.1", env: "H2_HOST" },
    http1: { type: "string", default: "on", env: "HYPER_H2_HTTP1" },
    publicUrl: { type: "string", default: "", env: "H2_PUBLIC_URL" },
    cert: { type: "string", default: "", env: "H2_CERT" },
    key: { type: "string", default: "", env: "H2_KEY" },
} as const satisfies ConfigSchema;
