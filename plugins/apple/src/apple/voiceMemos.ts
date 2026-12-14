/**
 * Lists Voice Memos recordings (title, date, duration) with the local .m4a path, newest first.
 *
 * `downloaded` says whether the audio file is present locally (iCloud may keep it remote). To get text,
 * pass the path to the whisper plugin (whisper.transcribe) — optional, not done here. Read-only.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Filter by title fragment. */
    q?: string;
    /** Maximum number of recordings. @default 50 @minimum 1 @maximum 1000 */
    limit?: number;
}): Promise<{
    total: number;
    count: number;
    recordings: Array<{ title: string; at: string | null; atLocal: string | null; durationSec: number; path: string | null; downloaded: boolean }>;
}> {
    return await ctx.fns.apple.request({ path: "/voicememos", query: { q: opts.q, limit: opts.limit } }) as any;
}
