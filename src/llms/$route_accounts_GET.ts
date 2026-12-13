/** Serves the live provider/account cards on the LLM connections page. */
export default async function (ctx: Context, _session: Session | null, _opts: { req?: Request }) {
    // The page should show live quota even before an account has handled its
    // first model request. Refresh provider usage endpoints, then list again so
    // accountsCard sees the snapshots just persisted by llm.recordUsage.
    const inventory = await ctx.fns.llm.listAccounts({});
    const [, logins] = await Promise.all([
        ctx.fns.llm.refreshUsage({ accounts: inventory.map((a: any) => ({ provider: a.provider, account: a.account })) }),
        Promise.resolve(ctx.fns.llm.accountLoginStatus({})),
    ]);
    const accounts = await ctx.fns.llm.listAccounts({});
    return new Response(ctx.fns.llms.accountsCard({ accounts, logins, claudePool: await claudePool(ctx) }), { headers: { "content-type": "text/html; charset=utf-8" } });
}

// Which managed Claude account every pooled chat uses now; the page still renders when the pool cannot be read.
async function claudePool(ctx: Context): Promise<{ enabled: boolean; current: string | null }> {
    try { const pool = await ctx.fns.llm.claudePoolSelect({ readOnly: true }); return { enabled: pool.enabled, current: pool.account }; }
    catch { return { enabled: false, current: null }; }
}
