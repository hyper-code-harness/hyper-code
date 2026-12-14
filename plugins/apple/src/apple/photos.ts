/**
 * Lists Apple Photos library metadata in a date window: capture time, photo/video, favorite, GPS location, recognized persons and albums.
 *
 * Metadata only — no image bytes are read or returned. Filter by a named person or album. Read-only.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Window start, ISO date. @default 30 days ago */
    from?: string;
    /** Window end, ISO date. @default now */
    to?: string;
    /** Only assets with a recognized person whose name contains this text. */
    person?: string;
    /** Only assets in an album whose title contains this text. */
    album?: string;
    /** Maximum number of assets. @default 100 @minimum 1 @maximum 2000 */
    limit?: number;
}): Promise<{
    from: string;
    to: string;
    inRange: number;
    count: number;
    photos: Array<{ uuid: string; at: string | null; atLocal: string | null; kind: string; favorite: boolean; location: { lat: number; lon: number } | null; persons: string[]; albums: string[]; filename: string | null }>;
}> {
    return await ctx.fns.apple.request({ path: "/photos", query: { from: opts.from, to: opts.to, person: opts.person, album: opts.album, limit: opts.limit } }) as any;
}
