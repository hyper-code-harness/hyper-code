// Popup RPC entrypoint used by the typed +Claude/+Codex buttons.
/** Returns the safe popup content for starting one official provider login. */
/**
 * Build the typed account-login popup for Claude Code or Codex.
 *
 * The form posts to the provider-specific login route. It explains where the
 * credential will live and explicitly guarantees that no access/refresh token
 * is returned through the popup RPC.
 *
 * @param opts.provider Provider login type.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Provider to authenticate. */ provider: "claude-code" | "codex" | "xai" | "google-ultra";
    /** Existing account slot to reconnect. */ account?: string;
}): string {
    const provider = opts.provider;
    if (provider === "google-ultra") {
        const account = ctx.fns.w.escape({ text: opts.account || "default" });
        return ctx.fns.ui.popupContent({ title: "Google AI Ultra", html: `
            <form hx-popup="llms.startLoginFromPopup" hx-popup-params='{"provider":"google-ultra"}' class="space-y-3">
              <label class="block text-xs">Account name<input class="input input-bordered input-sm w-full" name="account" required pattern="[\\w.-]{1,40}" value="${account}"${opts.account ? ' readonly' : ''}></label>
              ${ctx.fns.w.button({ label: "Start Google login", submit: true, tone: "primary" })}
            </form>` });
    }
    if (provider !== "claude-code" && provider !== "codex" && provider !== "xai") throw new Error("unsupported provider");
    return ctx.fns.ui.popupContent({
        title: opts.account ? `Reconnect ${opts.account}` : provider === "claude-code" ? "Add Claude Code account" : provider === "xai" ? "Add Grok account" : "Add Codex account",
        kind: "login",
        html: ctx.fns.llms.loginPopup({ provider, flow: null, account: opts.account }),
    });
}
