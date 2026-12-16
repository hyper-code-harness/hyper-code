/**
 * Report Google AI Ultra plan accounts and safe sign-in progress.
 *
 * Returns account metadata, the public authorization URL of a pending sign-in
 * and the Unpaid Services notice; tokens and the DPoP key are never exposed.
 */
export default async function (ctx: Context, _session: Session | null, _opts?: {}): Promise<{
    configured: boolean; connected: boolean;
    accounts: Array<{ account: string; label: string | null; expiresAt: number }>;
    pending: { account: string; authUrl: string; status: string; error: string | null } | null;
    notice: string;
}> {
    const cfg = await ctx.fns.llm.googleUltraConfig({});
    const rows = await ctx.fns.procs.db.select({ sql: "SELECT account,label,expires_at FROM oauth_credentials WHERE provider=? ORDER BY account='default' DESC,account", params: ["google-ultra"] }) as any[];
    const flows = [...((ctx.state as any).llm?.googleUltraOAuth?.pending?.values?.() ?? [])] as any[];
    const p = flows.find(f => f.status === "pending") ?? flows.at(-1);
    return { configured: !!cfg.clientId, connected: rows.length > 0,
        accounts: rows.map(r => ({ account: String(r.account), label: r.label ? String(r.label) : null, expiresAt: Number(r.expires_at) })),
        pending: p ? { account: p.account, authUrl: p.authUrl, status: p.status, error: p.error ?? null } : null,
        notice: `Requests on the Google AI Ultra plan follow Google's Unpaid Services terms: Google may log and review prompts and responses. ${cfg.termsUrl}` };
}
