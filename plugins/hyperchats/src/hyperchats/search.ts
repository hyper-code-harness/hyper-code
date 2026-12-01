/**
 * Full-text search over the messages of all chats on a remote Hyper (or one chat).
 *
 * Use to find where something was discussed. Returns the chat, the message index and a snippet with the match in
 * **bold**; open the place with hyperchats.read({ peer, chat, around: messageIdx }). Only person and agent messages of
 * listed chats are searched. Query syntax: words (any), "exact phrase", AND/OR.
 * @param opts.peer Configured peer name.
 * @param opts.query Words or "phrase" to find.
 * @param opts.chat Only this chat id.
 * @param opts.limit Maximum hits. @default 20 @minimum 1 @maximum 100
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Configured peer name. */
        peer: string;
        /** Words or "phrase" to find. */
        query: string;
        /** Only this chat id. */
        chat?: string;
        /** Maximum hits. @default 20 @minimum 1 @maximum 100 */
        limit?: number;
    },
): Promise<Array<{ chat: string; title: string; messageIdx: number; role: string; ts: number; snippet: string }>> {
    const qs = new URLSearchParams({ q: opts.query, limit: String(Math.max(1, Math.min(100, opts.limit ?? 20))) });
    if (opts.chat) qs.set("agent", opts.chat);
    const body = await ctx.fns.hyperchats.request({ peer: opts.peer, path: `/api/mobile/v1/search?${qs}` });
    return (body.hits ?? []).map((h: any) => ({
        chat: String(h.agentId), title: String(h.title ?? ""), messageIdx: Number(h.messageIdx), role: String(h.role), ts: Number(h.ts),
        snippet: String(h.snippet ?? "").replace(/<\/?b>/g, "**"),
    }));
}
