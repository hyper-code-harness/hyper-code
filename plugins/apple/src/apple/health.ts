/**
 * Reports whether the local apple-bridge service is up and the status of every Apple data source.
 *
 * Each source is `ok`, `no-fda` (Full Disk Access not granted to ~/.hyper/bin/apple-bridge),
 * `no-permission`, `not-used` (the app has no data on this Mac) or `not-available` (this macOS
 * version does not have it). Call this first when another apple.* function fails.
 */
export default async function (ctx: Context, _session: Session | null, _opts: {}): Promise<{
    ok: boolean;
    version: string;
    fullDiskAccess: boolean;
    sources: Record<string, { status: "ok" | "no-fda" | "no-permission" | "not-used" | "not-available" | "error"; detail?: string }>;
}> {
    return await ctx.fns.apple.request({ path: "/health" }) as any;
}
