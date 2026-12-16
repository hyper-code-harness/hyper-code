/**
 * Return a valid Google AI Ultra access token for one account.
 *
 * Refreshes 5 minutes before expiry under the row lock with the stored DPoP
 * key and nonce, then stores the new access token and nonce. Google keeps the
 * refresh token, so it is not rotated.
 * @param opts.account Named credential slot from google-ultra/<account>:model. @default "default"
 */
export default async function (ctx: Context, _session: Session | null, opts?: {
    /** Named credential slot. @default "default" */ account?: string;
}): Promise<string> {
    const provider = "google-ultra", account = String(opts?.account ?? "").trim() || "default";
    const pool: any = await ctx.fns.procs.db.conn();
    try { return await pool.begin(async (tx: any) => {
        const [row]: any[] = Array.from(await tx.unsafe("SELECT access_enc,refresh_enc,expires_at,metadata FROM oauth_credentials WHERE provider=$1 AND account=$2 FOR UPDATE", [provider, account]));
        if (!row) throw new Error(`Google AI Ultra OAuth is not connected for account "${account}"`);
        if (Number(row.expires_at) - 5 * 60_000 > Date.now()) return ctx.fns.llm.decryptOAuthSecret({ provider, field: "access", envelope: row.access_enc });
        const meta = JSON.parse(String(row.metadata || "{}"));
        const dpopKey = JSON.parse(await ctx.fns.llm.decryptOAuthSecret({ provider, field: "dpopKey", envelope: meta.dpopKey }));
        const refreshToken = await ctx.fns.llm.decryptOAuthSecret({ provider, field: "refresh", envelope: row.refresh_enc });
        const token = await ctx.fns.llm.exchangeGoogleUltraOAuth({ grant: "refresh_token", refreshToken, dpopKey, dpopNonce: meta.dpopNonce });
        const accessEnc = await ctx.fns.llm.encryptOAuthSecret({ provider, field: "access", value: token.access });
        const refreshEnc = token.refresh ? await ctx.fns.llm.encryptOAuthSecret({ provider, field: "refresh", value: token.refresh }) : row.refresh_enc;
        await tx.unsafe("UPDATE oauth_credentials SET access_enc=$1,refresh_enc=$2,expires_at=$3,metadata=$4,version=version+1,updated_at=$5 WHERE provider=$6 AND account=$7",
            [accessEnc, refreshEnc, token.expiresAt, JSON.stringify({ ...meta, dpopNonce: token.dpopNonce ?? meta.dpopNonce ?? null }), Date.now(), provider, account]);
        return token.access;
    }); } catch (e: any) { const msg = String(e?.message ?? ""); if (/^Google (?:AI Ultra |token refresh failed:)/.test(msg) || /fetch|network|timed? ?out|abort/i.test(msg)) throw e; throw new Error("Google AI Ultra OAuth refresh failed; sign in again"); }
}
