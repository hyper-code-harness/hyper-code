/**
 * Summarizes the Apple Photos library: total asset count, user albums with sizes and named recognized persons with face counts.
 *
 * Use to discover album and person names for apple.photos filters. Metadata only, read-only.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Maximum albums and persons each. @default 200 @minimum 1 @maximum 2000 */
    limit?: number;
}): Promise<{
    assets: number;
    albums: Array<{ title: string; count: number | null }>;
    persons: Array<{ name: string; faces: number | null }>;
}> {
    return await ctx.fns.apple.request({ path: "/photos/albums", query: { limit: opts.limit } }) as any;
}
