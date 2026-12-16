// Form RPC target: starts the real provider login and immediately replaces the
// popup body with safe progress (URL/code for Codex, browser instruction for
// Claude). No credential crosses this RPC boundary.
/** Starts a typed subscription login and returns its safe progress popup. */
/**
 * Start an official Claude Code or Codex account login from the popup form.
 *
 * Returns only account name, status, verification URL and device code. Access
 * and refresh tokens remain exclusively in the provider-owned credential store.
 *
 * @param opts.provider Provider login type.
 * @param opts.account New account slot name.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Provider to authenticate. */ provider: "claude-code" | "codex" | "xai" | "google-ultra";
    /** Google redirect for a browser on another device. */ callbackUrl?: string;
    /** Account slot name. */ account: string;
}): Promise<string> {
    const provider = opts.provider;
    if (provider === "google-ultra") {
        const title = "Google AI Ultra";
        const account = opts.account;
        if (!/^[\w.-]{1,40}$/.test(account)) throw new Error("Invalid account name");
        if (opts.callbackUrl) {
            await ctx.fns.llm.completeGoogleUltraOAuth({ account, url: opts.callbackUrl });
            return ctx.fns.ui.popupContent({ title, html: '<a href="/llms">Connected. Refresh accounts</a>' });
        }
        const flow = await ctx.fns.llm.startGoogleUltraOAuth({ account });
        const esc = (text: string) => ctx.fns.w.escape({ text });
        return ctx.fns.ui.popupContent({ title, html: `<div class="space-y-3 text-sm">
          <p>${esc(flow.notice)} <a class="link" target="_blank" rel="noreferrer" href="${esc(flow.termsUrl)}">Google terms</a></p>
          <a class="btn btn-primary" target="_blank" rel="noreferrer" href="${esc(flow.authUrl)}">Sign in with Google</a>
          <p>After signing in, <a class="link" href="/llms">refresh accounts</a>.</p>
          <details><summary>Can’t reach 127.0.0.1 on this device?</summary>
            <form hx-popup="llms.startLoginFromPopup" hx-popup-params="${esc(JSON.stringify({ provider, account }))}" class="space-y-2">
              <label>Paste the full redirect URL from the address bar<input class="input input-bordered w-full" type="password" name="callbackUrl" autocomplete="off" required></label>
              ${ctx.fns.w.button({ label: "Finish login", submit: true })}
            </form></details></div>` });
    }
    if (provider !== "claude-code" && provider !== "codex" && provider !== "xai") throw new Error("unsupported provider");
    if (provider === "xai") await ctx.fns.llm.startXaiOAuth({ account: opts.account });
    else await ctx.fns.llm.startAccountLogin({ provider, account: opts.account });
    const flow = [...ctx.fns.llm.accountLoginStatus({})].reverse().find((f: any) => f.provider === provider && f.account === opts.account) ?? null;
    return ctx.fns.ui.popupContent({
        title: provider === "claude-code" ? "Claude Code login" : provider === "xai" ? "Grok device login" : "Codex login",
        kind: "login-progress",
        html: ctx.fns.llms.loginPopup({ provider, flow }),
    });
}
