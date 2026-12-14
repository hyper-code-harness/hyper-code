/**
 * Lists Safari browsing history visits (title, URL, time, total visit count), newest first.
 *
 * Covers Safari on this Mac and iCloud-synced devices as far as Safari stores them locally. Read-only.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Start of the window: a duration like "1d", "7d" or an ISO date. @default 7d */
    since?: string;
    /** Filter by URL or title fragment. */
    q?: string;
    /** Maximum number of visits. @default 100 @minimum 1 @maximum 2000 */
    limit?: number;
}): Promise<{
    since: string;
    count: number;
    visits: Array<{ at: string; atLocal: string; title: string | null; url: string; totalVisits: number }>;
}> {
    return await ctx.fns.apple.request({ path: "/safari/history", query: { since: opts.since, q: opts.q, limit: opts.limit } }) as any;
}
