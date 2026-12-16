/**
 * Finish a pending Google AI Ultra sign-in from the pasted final URL.
 *
 * For a browser on another machine: the person copies the
 * http://127.0.0.1:<port>/oauth2callback?... URL from its address bar. The
 * state must match the pending sign-in; error/code are handled exactly as in
 * the loopback callback.
 * @param opts.url Final redirect URL from the browser address bar.
 * @param opts.account Account slot of the pending sign-in. @default "default"
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Final redirect URL from the browser address bar. */ url: string;
    /** Account slot of the pending sign-in. @default "default" */ account?: string;
}): Promise<{ ok: true; account: string }> {
    const account = String(opts.account ?? "").trim() || "default";
    const flow: any = (ctx.state as any).llm?.googleUltraOAuth?.pending?.get(account);
    if (!flow || flow.status !== "pending") throw new Error("no pending Google AI Ultra sign-in for this account; start it again");
    let url: URL;
    try { url = new URL(String(opts.url).trim()); } catch { throw new Error("paste the full URL from the browser address bar"); }
    await flow.complete(url);
    return { ok: true, account };
}
