/**
 * Draws the context ring of a chat from the token count and the window the caller gives.
 *
 * The drawing half of chat.contextRing: it reads nothing, so a design board or a test draws the ring with literal
 * numbers. Grey up to 70 %, amber to 90 %, red beyond; the tooltip gives the exact numbers and a click opens the
 * compact form. Without a known window it shows the token count alone. Empty while nothing was used yet.
 * @param opts.agentId Agent whose compact form the ring opens.
 * @param opts.used Tokens of the last request, prompt plus completion; 0 draws nothing.
 * @param opts.window Context window of the model in tokens; without one the count is shown instead of a share.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Agent whose compact form the ring opens. */
    agentId: string;
    /** Tokens of the last request, prompt plus completion; 0 draws nothing. */
    used: number;
    /** Context window of the model in tokens; without one the count is shown instead of a share. */
    window?: number | null;
}): string {
    const id = String(opts.agentId ?? "");
    const used = Number(opts.used) || 0;
    if (!used) return "";
    const window = Number(opts.window ?? 0);
    const k = (n: number) => n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
    const share = window > 0 ? Math.min(1, used / window) : 0;
    const title = window > 0 ? `Context ${k(used)} of ${k(window)} · ${Math.round(share * 100)}% — click to compact` : `Context ${k(used)} tokens — click to compact`;
    const action = { popup: { method: "chat.compactPopup", params: { agentId: id } } };
    return window > 0
        ? ctx.fns.w.ring({ value: share * 100, size: 16, action, title })
        : ctx.fns.w.ring({ value: 0, size: 16, label: k(used), action, title });
}
