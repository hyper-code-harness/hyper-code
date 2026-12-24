/**
 * Downloads one file attached to a chat on a remote Hyper and saves it locally.
 *
 * Use with a `file` from hyperchats.search or the `files` of a message from hyperchats.read. Keeps the file with the
 * calling agent's chat (attachments.add), or writes it to `to`, and returns the local path; text files and PDFs can
 * then be read as usual. The remote Hyper serves only files that belong to that chat. Files are capped at 100 MB.
 * @param opts.peer Peer name: from hyperchats.peers or a Hyper name from hyperchats.hypers.
 * @param opts.chat Chat id on the remote Hyper.
 * @param opts.id Attachment id (file.id).
 * @param opts.to Absolute local file path to write; default is the chat's blob folder, or the scratch folder outside a chat.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Peer name: from hyperchats.peers or a Hyper name from hyperchats.hypers. */
        peer: string;
        /** Chat id on the remote Hyper. */
        chat: string;
        /** Attachment id (file.id). */
        id: string;
        /** Absolute local file path to write; default is the chat's blob folder, or the scratch folder outside a chat. */
        to?: string;
    },
): Promise<{ path: string; name: string; mimeType: string; size: number }> {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(opts.chat)) throw new Error("hyperchats: invalid chat id");
    if (!/^[A-Za-z0-9-]{1,80}$/.test(opts.id)) throw new Error("hyperchats: invalid file id");
    const got = await ctx.fns.hyperchats.request({ peer: opts.peer, path: `/api/mobile/v1/agents/${encodeURIComponent(opts.chat)}/attachments/${encodeURIComponent(opts.id)}`, raw: true, timeoutMs: 120_000 }) as { bytes: Uint8Array; contentType: string; disposition: string };
    const fromHeader = /filename="([^"]+)"/.exec(got.disposition)?.[1] ?? "file";
    const name = fromHeader.replace(/[\\/\u0000-\u001f]/g, "_").replace(/^\.+/, "_").slice(0, 200) || "file";
    const mimeType = got.contentType.split(";")[0]!.trim();
    if (!opts.to && (session?.agent?.id ?? session?.agentId)) return { path: (await ctx.fns.attachments.add({ bytes: got.bytes, name })).path, name, mimeType, size: got.bytes.length };
    let path = opts.to;
    if (path) { if (!path.startsWith("/")) throw new Error("hyperchats: `to` must be an absolute path"); }
    else path = await ctx.fns.workspace.tmp({ path: `hyperchats/${opts.peer.replace(/[^A-Za-z0-9_-]/g, "_")}/${opts.chat}/${opts.id.slice(0, 8)}-${name}` });
    await Bun.write(path, got.bytes);
    return { path, name, mimeType, size: got.bytes.length };
}
