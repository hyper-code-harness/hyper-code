/**
 * Lists recent iMessage/SMS/RCS messages from the local Messages database, newest first.
 *
 * Text decoded from attributedBody when the plain column is empty; senders resolved to contact
 * names; times as ISO UTC (`at`) and Europe/Lisbon (`atLocal`). Filter by chat or handle.
 * Read-only: nothing is sent or marked read.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Window start: a duration like "7d", "12h", "30m" or an ISO date. @default "7d" */
    since?: string;
    /** Maximum messages to return. @default 50 @minimum 1 @maximum 500 */
    limit?: number;
    /** Only this chat (id from apple.chats). */
    chatId?: number;
    /** Only messages with this phone number or email (any format). */
    handle?: string;
    /** Include messages written by the owner of the Mac. @default true */
    fromMe?: boolean;
}): Promise<{ since: string; count: number; messages: Array<{ id: number; at: string; atLocal: string; fromMe: boolean; service: string; sender: string | null; senderName: string | null; chat: { id: number; identifier: string; name: string | null; group: boolean } | null; text: string; hasAttachments: boolean }> }> {
    return await ctx.fns.apple.request({ path: "/messages/recent", query: { since: opts.since, limit: opts.limit, chatId: opts.chatId, handle: opts.handle, fromMe: opts.fromMe === false ? "false" : undefined } }) as any;
}
