/**
 * Remove Google AI Ultra credentials and stop a pending sign-in.
 * @param opts.account Named credential slot to delete. @default "default"
 * @param opts.all Delete every Google AI Ultra account. @default false
 */
export default async function (ctx: Context, _session: Session | null, opts?: {
    /** Named credential slot to delete. @default "default" */ account?: string;
    /** Delete every Google AI Ultra account. @default false */ all?: boolean;
}): Promise<{ ok: true }> {
    const account = String(opts?.account ?? "").trim() || "default";
    await ctx.fns.procs.db.run(opts?.all ? { sql: "DELETE FROM oauth_credentials WHERE provider=?", params: ["google-ultra"] } : { sql: "DELETE FROM oauth_credentials WHERE provider=? AND account=?", params: ["google-ultra", account] });
    const state = (ctx.state as any).llm;
    if (state) delete state.accountInventoryCache;
    for (const [key, flow] of [...(state?.googleUltraOAuth?.pending?.entries?.() ?? [])] as any[]) {
        if (!opts?.all && key !== account) continue;
        try { flow.server?.stop(true); } catch {}
        state.googleUltraOAuth.pending.delete(key);
    }
    return { ok: true };
}
