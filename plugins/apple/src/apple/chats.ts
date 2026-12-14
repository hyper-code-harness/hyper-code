/**
 * Lists Messages conversations with participants resolved to contact names, most recent first.
 *
 * Returns chat id (for apple.recentMessages chatId), title, service, group flag, message count and
 * last activity. Optional substring filter on title, identifier or participant. Read-only.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Substring filter on chat title, identifier or participant name/handle. */
    q?: string;
    /** Maximum chats. @default 50 @minimum 1 @maximum 500 */
    limit?: number;
}): Promise<{ total: number; count: number; chats: Array<{ id: number; identifier: string; title: string; service: string; group: boolean; participants: string[]; messages: number; lastAt: string | null; lastAtLocal: string | null }> }> {
    return await ctx.fns.apple.request({ path: "/messages/chats", query: { q: opts.q, limit: opts.limit } }) as any;
}
