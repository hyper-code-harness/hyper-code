/**
 * Summarizes app usage time on this Mac (Screen Time data from knowledgeC.db): minutes and sessions per app, most used first.
 *
 * `latestRecord` shows how fresh the data is; on newer macOS versions the store may stop being updated
 * (data moved to Biome), in which case the source reports not-available. Read-only.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Start of the window: a duration like "1d", "7d" or an ISO date. @default 1d */
    since?: string;
    /** Maximum number of apps. @default 30 @minimum 1 @maximum 500 */
    limit?: number;
}): Promise<{
    since: string;
    latestRecord: string | null;
    count: number;
    apps: Array<{ app: string; minutes: number; sessions: number; lastAt: string | null }>;
}> {
    return await ctx.fns.apple.request({ path: "/screentime", query: { since: opts.since, limit: opts.limit } }) as any;
}
