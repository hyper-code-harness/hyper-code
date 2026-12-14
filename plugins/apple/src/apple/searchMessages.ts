/**
 * Full-text searches local Messages (iMessage/SMS/RCS) by a case-insensitive substring, newest first.
 *
 * Also searches text stored only in attributedBody. Same message shape as apple.recentMessages,
 * plus `scanned` — how many messages in the window were examined. Read-only.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Substring to find in the message text. */
    q: string;
    /** Window start: duration ("30d") or ISO date. @default "365d" */
    since?: string;
    /** Maximum matches. @default 50 @minimum 1 @maximum 500 */
    limit?: number;
}): Promise<{ since: string; scanned: number; count: number; messages: Array<Record<string, any>> }> {
    if (!opts.q?.trim()) throw new Error("apple.searchMessages: q is required");
    return await ctx.fns.apple.request({ path: "/messages/search", query: { q: opts.q, since: opts.since, limit: opts.limit } }) as any;
}
