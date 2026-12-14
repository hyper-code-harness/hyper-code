/**
 * Lists Apple Mail message envelopes (date, subject, sender, mailbox, read flag) from the local Envelope Index, newest first.
 *
 * Headers only — message bodies are not read. Works only when the Mail app is set up on this Mac
 * (otherwise the source is not-used); Gmail has its own google plugin. Read-only.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Start of the window: a duration like "1d", "7d" or an ISO date. @default 7d */
    since?: string;
    /** Filter by subject or sender fragment. */
    q?: string;
    /** Maximum number of messages. @default 50 @minimum 1 @maximum 1000 */
    limit?: number;
}): Promise<{
    since: string;
    total: number;
    count: number;
    messages: Array<{ at: string; atLocal: string; subject: string | null; sender: string | null; senderName: string | null; mailbox: string | null; read: boolean | null }>;
}> {
    return await ctx.fns.apple.request({ path: "/mail", query: { since: opts.since, q: opts.q, limit: opts.limit } }) as any;
}
