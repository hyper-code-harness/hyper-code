/**
 * Encrypt and persist one Google AI Ultra plan credential.
 *
 * Access and refresh tokens go to oauth_credentials (provider google-ultra)
 * like xAI; the DPoP private key is encrypted into metadata, the public DPoP
 * nonce sits next to it.
 * @param opts.access OAuth access token.
 * @param opts.refresh DPoP-bound refresh token.
 * @param opts.expiresAt Access-token expiry, Unix ms.
 * @param opts.dpopKey P-256 private JWK the refresh token is bound to.
 * @param opts.dpopNonce Last DPoP-Nonce Google sent for refreshes.
 * @param opts.scopes Granted scope string.
 * @param opts.account Named credential slot. @default "default"
 * @param opts.label Human-readable label, e.g. the Google email.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** OAuth access token. */ access: string;
    /** DPoP-bound refresh token. */ refresh: string;
    /** Access-token expiry, Unix ms. */ expiresAt: number;
    /** P-256 private JWK. */ dpopKey: { kty: string; crv: string; x: string; y: string; d: string };
    /** Last refresh DPoP nonce. */ dpopNonce?: string | null;
    /** Granted scope string. */ scopes?: string | null;
    /** Named credential slot. @default "default" */ account?: string;
    /** Human-readable label. */ label?: string | null;
}): Promise<{ ok: true }> {
    const provider = "google-ultra", account = String(opts.account ?? "").trim().slice(0, 40) || "default";
    const enc = (field: "access" | "refresh" | "dpopKey", value: string) => ctx.fns.llm.encryptOAuthSecret({ provider, field, value });
    const [accessEnc, refreshEnc, keyEnc] = await Promise.all([enc("access", opts.access), enc("refresh", opts.refresh), enc("dpopKey", JSON.stringify(opts.dpopKey))]);
    const metadata = JSON.stringify({ dpopKey: keyEnc, dpopNonce: opts.dpopNonce ?? null });
    const now = Date.now();
    await ctx.fns.procs.db.run({ sql: `INSERT INTO oauth_credentials
      (provider,account,label,access_enc,refresh_enc,expires_at,scopes,metadata,version,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,1,?,?) ON CONFLICT(provider,account) DO UPDATE SET
      access_enc=excluded.access_enc,refresh_enc=excluded.refresh_enc,expires_at=excluded.expires_at,scopes=excluded.scopes,metadata=excluded.metadata,
      label=COALESCE(excluded.label,oauth_credentials.label),version=oauth_credentials.version+1,updated_at=excluded.updated_at`,
      params: [provider, account, opts.label ?? null, accessEnc, refreshEnc, opts.expiresAt, opts.scopes ?? null, metadata, now, now] });
    const state = (ctx.state as any).llm;
    if (state) delete state.accountInventoryCache;
    return { ok: true };
}
