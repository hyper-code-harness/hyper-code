// Token endpoint rules ported from pi-mono (MIT, Earendil Inc., commit c0076e5), packages/ai/src/auth/oauth/google-ai-ultra.ts.
/**
 * Call Google's token endpoint with a DPoP proof for a code exchange or a refresh.
 *
 * A refresh retries once on use_dpop_nonce (fresh nonce from the response) and
 * once on invalid_dpop_proof (iat from Google's Date header). invalid_grant and
 * unauthorized_client mean the sign-in is gone. Errors never include tokens.
 * @param opts.grant authorization_code or refresh_token.
 * @param opts.dpopKey P-256 private JWK bound to this sign-in.
 * @param opts.code Authorization code (authorization_code).
 * @param opts.verifier PKCE verifier (authorization_code).
 * @param opts.redirectUri Loopback redirect URI used at authorize (authorization_code).
 * @param opts.refreshToken Refresh token (refresh_token).
 * @param opts.dpopNonce Last nonce Google sent for refreshes.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Grant type. */ grant: "authorization_code" | "refresh_token";
    /** P-256 private JWK bound to this sign-in. */ dpopKey: { kty: string; crv: string; x: string; y: string; d: string };
    /** Authorization code. */ code?: string;
    /** PKCE verifier. */ verifier?: string;
    /** Loopback redirect URI. */ redirectUri?: string;
    /** Refresh token. */ refreshToken?: string;
    /** Last refresh nonce. */ dpopNonce?: string | null;
}): Promise<{ access: string; refresh: string | null; expiresAt: number; scopes: string | null; idToken: string | null; dpopNonce: string | null }> {
    const cfg = await ctx.fns.llm.googleUltraConfig({});
    const refresh = opts.grant === "refresh_token";
    const params: Record<string, string> = refresh
        ? { grant_type: "refresh_token", refresh_token: String(opts.refreshToken) }
        : { grant_type: "authorization_code", code: String(opts.code), code_verifier: String(opts.verifier), redirect_uri: String(opts.redirectUri) };
    // The code exchange's jti is the code's hash: a random jti fails and burns the single-use code.
    const codeJti = refresh ? null : Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(opts.code)))).toString("base64url");
    const proof: { nonce?: string; iat?: number } = refresh && opts.dpopNonce ? { nonce: opts.dpopNonce } : {};
    const post = async () => {
        const jti = codeJti ?? Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
        const dpop = await ctx.fns.llm.googleUltraDpopProof({ key: opts.dpopKey, htu: cfg.tokenUrl, jti, ...proof });
        const res = await fetch(cfg.tokenUrl, { method: "POST", signal: AbortSignal.timeout(30_000),
            headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", "user-agent": cfg.userAgent, DPoP: dpop },
            body: new URLSearchParams({ ...params, client_id: cfg.clientId, client_secret: cfg.clientSecret }) });
        let body: any; try { body = JSON.parse(await res.text()); } catch { body = { error: `HTTP ${res.status}` }; }
        const date = Date.parse(res.headers.get("date") ?? "");
        return { status: res.status, body, nonce: res.headers.get("dpop-nonce"), serverTime: Number.isNaN(date) ? undefined : Math.floor(date / 1000) };
    };
    let r = await post();
    for (let retry = 0; refresh && retry < 2; retry++) {
        if (r.body.error === "use_dpop_nonce" && r.nonce && proof.nonce !== r.nonce) proof.nonce = r.nonce;
        else if (r.body.error === "invalid_dpop_proof" && proof.iat === undefined && r.serverTime) proof.iat = r.serverTime;
        else break;
        r = await post();
    }
    if (r.status !== 200 || !r.body.access_token) {
        if (r.body.error === "invalid_grant" || r.body.error === "unauthorized_client") throw new Error("Google AI Ultra sign-in is no longer valid; sign in again");
        const err: any = new Error(`Google ${refresh ? "token refresh" : "sign-in"} failed: ${r.status} ${String(r.body.error ?? "")} ${String(r.body.error_description ?? "")}`.trim());
        err.code = r.body.error; throw err;
    }
    return { access: r.body.access_token, refresh: r.body.refresh_token ?? null, expiresAt: Date.now() + (Number(r.body.expires_in) || 3599) * 1000,
        scopes: r.body.scope ?? null, idToken: r.body.id_token ?? null, dpopNonce: refresh ? (r.nonce ?? proof.nonce ?? null) : null };
}
