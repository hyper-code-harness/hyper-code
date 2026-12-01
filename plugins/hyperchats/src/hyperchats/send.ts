/**
 * Writes a message into an existing chat on a remote Hyper as you, and returns the cursor to wait for the answer.
 *
 * The remote Hyper records the message under your own user (the hub vouches who you are), exactly as if you typed it
 * there, and its agent starts a turn. Pass a stable `key` and reuse it when retrying after a timeout: the message is
 * stored once and the retry answers `duplicate: true`. Then call hyperchats.reply({ peer, chat, after: cursor }).
 * This is an outward action in someone else's chat: send only what the person asked to send.
 * @param opts.peer Configured peer name.
 * @param opts.chat Chat id on the remote Hyper.
 * @param opts.text Message text, up to 32000 characters.
 * @param opts.key Idempotency key, up to 200 characters; a new random one when omitted.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Configured peer name. */
        peer: string;
        /** Chat id on the remote Hyper. */
        chat: string;
        /** Message text, up to 32000 characters. */
        text: string;
        /** Idempotency key, up to 200 characters; a new random one when omitted. */
        key?: string;
    },
): Promise<{ chat: string; messageIdx: number; duplicate: boolean; key: string; cursor: number }> {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(opts.chat)) throw new Error("hyperchats: invalid chat id");
    const text = String(opts.text ?? "").trim();
    if (!text) throw new Error("hyperchats: empty message");
    if (text.length > 32_000) throw new Error("hyperchats: message is longer than 32000 characters");
    const key = (opts.key ?? `hc-${Bun.randomUUIDv7()}`).trim();
    if (!key || key.length > 200) throw new Error("hyperchats: key must be 1-200 characters");
    const path = `/api/mobile/v1/agents/${encodeURIComponent(opts.chat)}`;
    // Cursor first: the answer is whatever the chat gets after this point.
    const before = await ctx.fns.hyperchats.request({ peer: opts.peer, path: `${path}/events?limit=1` });
    const body = await ctx.fns.hyperchats.request({ peer: opts.peer, path: `${path}/messages`, method: "POST", body: { text, debounceMs: 0, requestId: key }, headers: { "idempotency-key": key } });
    return { chat: opts.chat, messageIdx: Number(body.messageIdx), duplicate: body.duplicate === true, key, cursor: Number(before.nextAfter ?? 0) };
}
