// Sign-in flow ported from pi-mono (MIT, Earendil Inc., commit c0076e5), packages/ai/src/auth/oauth/google-ai-ultra.ts.
/**
 * Start a Google AI Ultra plan sign-in: loopback redirect, PKCE, nonce, DPoP.
 *
 * Listens on 127.0.0.1:<free port>/oauth2callback, returns the Google consent
 * URL plus the Unpaid Services notice Google requires at sign-in. The callback
 * exchanges the code with a DPoP proof, checks the granted scope and the ID
 * token (issuer, audience, nonce, expiry) and stores the credential.
 * Fails at once while googleUltraClientId is empty.
 * @param opts.account Named credential slot receiving the sign-in. @default "default"
 * @param opts.label Human-readable account label.
 */
export default async function (ctx: Context, _session: Session | null, opts?: {
    /** Named credential slot. @default "default" */ account?: string;
    /** Human-readable account label. */ label?: string | null;
}): Promise<{ account: string; authUrl: string; redirectUri: string; notice: string; termsUrl: string }> {
    const cfg = await ctx.fns.llm.googleUltraConfig({});
    if (!cfg.clientId) throw new Error("Hyper needs its own Google-approved OAuth client for the AI Ultra plan: set the googleUltraClientId and googleUltraClientSecret settings once Google approves it.");
    const account = String(opts?.account ?? "").trim().slice(0, 40) || "default";
    const rnd = (n: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(n))).toString("base64url");
    const verifier = rnd(32), state = rnd(32), nonce = rnd(32);
    const challenge = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString("base64url");
    const { privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]) as CryptoKeyPair;
    const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", privateKey) as any;
    const dpopKey = { kty, crv, x, y, d };

    const root: any = ((ctx.state as any).llm ??= {}), store: any = (root.googleUltraOAuth ??= { pending: new Map() });
    try { store.pending.get(account)?.server?.stop(true); } catch {}
    const flow: any = { account, status: "pending", error: null };
    const page = (msg: string, status = 200) => new Response(`<!doctype html><meta charset="utf-8"><p style="font:16px system-ui;margin:3em">${msg}</p>`, { status, headers: { "content-type": "text/html; charset=utf-8" } });
    const finish = async (url: URL) => {
        if (url.searchParams.get("state") !== state) throw new Error("Sign-in state mismatch");
        const error = url.searchParams.get("error");
        if (error) throw new Error(error === "access_denied" ? "Sign-in was canceled" : `Google sign-in failed: ${error}`);
        const code = url.searchParams.get("code");
        if (!code) throw new Error("Missing authorization code");
        const token = await ctx.fns.llm.exchangeGoogleUltraOAuth({ grant: "authorization_code", code, verifier, redirectUri: flow.redirectUri, dpopKey });
        if (!token.refresh) throw new Error("Google sign-in returned no refresh token");
        if (!String(token.scopes ?? "").split(" ").includes(cfg.quotaScope)) throw new Error("Google did not grant access to the Google AI Ultra plan. Try signing in again.");
        // From the token endpoint over TLS, so claims are read without verifying the signature (OIDC Core 3.1.3.7).
        const claims: any = JSON.parse(Buffer.from(String(token.idToken ?? "").split(".")[1] ?? "", "base64url").toString("utf8") || "{}");
        const issuerOk = claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com";
        if (!issuerOk || claims.aud !== cfg.clientId || claims.nonce !== nonce || (claims.exp ?? 0) * 1000 <= Date.now() - 60_000) throw new Error("Google sign-in returned an ID token that failed validation");
        await ctx.fns.llm.saveGoogleUltraOAuth({ access: token.access, refresh: token.refresh, expiresAt: token.expiresAt, dpopKey, scopes: token.scopes, account, label: opts?.label ?? claims.email ?? null });
    };
    // One finish for both ways in: the loopback callback and a pasted final URL (llm.completeGoogleUltraOAuth).
    flow.complete = async (url: URL) => {
        try { await finish(url); flow.status = "connected"; }
        catch (e: any) { flow.status = "failed"; flow.error = String(e?.message ?? e); throw e; }
        finally { setTimeout(() => { try { flow.server.stop(true); } catch {} }, 1000); }
    };
    const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    // Loopback only, on a free port: Desktop app clients accept any port, 0.0.0.0 is not allowed.
    flow.server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: async (req) => {
        const url = new URL(req.url);
        if (url.pathname !== "/oauth2callback") return new Response("not found", { status: 404 });
        if (flow.status !== "pending") return page("This sign-in has already finished.");
        try { await flow.complete(url); return page("Hyper is connected to your Google AI Ultra plan. You can close this tab and return to Hyper."); }
        catch (e: any) { return page(`Hyper could not finish the Google sign-in: ${esc(flow.error ?? String(e?.message ?? e))}`, 400); }
    } });
    flow.redirectUri = `http://127.0.0.1:${flow.server.port}/oauth2callback`;
    // Long enough to finish a plan upgrade checkout in the browser.
    setTimeout(() => { if (flow.status === "pending") { flow.status = "failed"; flow.error = "sign-in timed out"; } try { flow.server.stop(true); } catch {} }, 10 * 60_000);
    flow.authUrl = `${cfg.authorizeUrl}?${new URLSearchParams({ client_id: cfg.clientId, redirect_uri: flow.redirectUri, response_type: "code", scope: cfg.scopes, code_challenge: challenge, code_challenge_method: "S256", state, nonce })}`;
    store.pending.set(account, flow);
    const notice = "Requests on the Google AI Ultra plan follow Google's Unpaid Services terms: Google may log and review prompts and responses.";
    return { account, authUrl: flow.authUrl, redirectUri: flow.redirectUri, notice, termsUrl: cfg.termsUrl };
}
