/**
 * Full-text search over the messages and attached files of all chats on a remote Hyper (or one chat).
 *
 * Use to find where something was discussed or which file holds it. Returns the chat, the message index and a snippet
 * with the match in **bold**; `kind: "file"` hits also carry `file` (fetch it with hyperchats.file). Open the place with
 * hyperchats.read({ peer, chat, around: messageIdx }). Only person and agent messages and the files of listed chats are
 * searched (file name and text of text files and PDFs). Query syntax: words (any), "exact phrase", AND/OR. To search
 * every Hyper at once use hyperchats.searchAll.
 * @param opts.peer Configured peer name.
 * @param opts.query Words or "phrase" to find.
 * @param opts.chat Only this chat id.
 * @param opts.limit Maximum hits. @default 20 @minimum 1 @maximum 100
 * @param opts.files Search attached files too. @default true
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
        /** Search attached files too. @default true */
        files?: boolean;
    },
): Promise<types.hyperchats.SearchHit[]> {
    const qs = new URLSearchParams({ q: opts.query, limit: String(Math.max(1, Math.min(100, opts.limit ?? 20))) });
    if (opts.chat) qs.set("agent", opts.chat);
    if (opts.files === false) qs.set("files", "0");
    const body = await ctx.fns.hyperchats.request({ peer: opts.peer, path: `/api/mobile/v1/search?${qs}` });
    const plain = (s: string) => s.replace(/<\/?b>/g, "**").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    return (body.hits ?? []).map((h: any) => ({
        peer: opts.peer, kind: h.kind === "file" ? "file" : "message", chat: String(h.agentId), title: String(h.title ?? ""), messageIdx: Number(h.messageIdx), role: String(h.role), ts: Number(h.ts),
        snippet: plain(String(h.snippet ?? "")),
        ...(h.kind === "file" && h.attachment ? { file: { id: String(h.attachment.id), name: String(h.attachment.name), mimeType: String(h.attachment.mimeType), size: Number(h.attachment.size) } } : {}),
    }));
}
