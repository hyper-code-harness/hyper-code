/**
 * Starts a new chat on a remote Hyper as you, optionally with a first message.
 *
 * Use when there is no fitting chat to write into. The chat gets the remote Hyper's default model and workspace; with
 * `text` the first message is sent right away (as hyperchats.send) and `cursor` is returned for hyperchats.reply.
 * This creates something in someone else's Hyper: do it only when the person asked.
 * @param opts.peer Peer name: from hyperchats.peers or a Hyper name from hyperchats.hypers.
 * @param opts.title Chat title, up to 200 characters.
 * @param opts.text First message.
 * @param opts.files Absolute local paths of files to attach to the first message.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Peer name: from hyperchats.peers or a Hyper name from hyperchats.hypers. */
        peer: string;
        /** Chat title, up to 200 characters. */
        title: string;
        /** First message. */
        text?: string;
        /** Absolute local paths of files to attach to the first message. */
        files?: string[];
    },
): Promise<{ chat: string; title: string; cursor: number | null; messageIdx: number | null }> {
    const title = String(opts.title ?? "").trim().slice(0, 200);
    if (!title) throw new Error("hyperchats: title is required");
    const created = await ctx.fns.hyperchats.request({ peer: opts.peer, path: "/api/mobile/v1/agents", method: "POST", body: { title } });
    const chat = String(created?.agent?.id ?? "");
    if (!chat) throw new Error("hyperchats: the remote Hyper did not return the new chat");
    if (!opts.text?.trim() && !opts.files?.length) return { chat, title, cursor: null, messageIdx: null };
    const sent = await ctx.fns.hyperchats.send({ peer: opts.peer, chat, text: opts.text ?? "", ...(opts.files ? { files: opts.files } : {}) });
    return { chat, title, cursor: sent.cursor, messageIdx: sent.messageIdx };
}
