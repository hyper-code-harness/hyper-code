/**
 * Lists or searches Apple Notes (title, folder, dates, a short snippet), newest modified first; password-locked notes are skipped.
 *
 * Search q matches title and the decoded note body. Use apple.note({ id }) for the full text. Read-only.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Text to find in title or body (case-insensitive). */
    q?: string;
    /** Only notes in folders whose name contains this text. */
    folder?: string;
    /** Maximum number of notes. @default 50 @minimum 1 @maximum 1000 */
    limit?: number;
}): Promise<{
    total: number;
    lockedSkipped: number;
    count: number;
    notes: Array<{ id: number; title: string; folder: string | null; modifiedAt: string | null; modifiedAtLocal: string | null; createdAt: string | null; snippet: string; match?: string }>;
}> {
    return await ctx.fns.apple.request({ path: "/notes", query: { q: opts.q, folder: opts.folder, limit: opts.limit } }) as any;
}
