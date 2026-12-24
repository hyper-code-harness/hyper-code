type Opts = {
    /** Local file to keep; a relative path is taken from the agent's workspace. */
    path?: string;
    /** File content, instead of path; needs name. */
    bytes?: Uint8Array;
    /** Readable name with extension. Defaults to the name in path. */
    name?: string;
    /** Chat the file belongs to; defaults to the calling agent. */
    agentId?: string;
    /** Store for a week only, with no link for the answer. @default false */
    temp?: boolean;
};
type Kept = { id: string; path: string; url: string; markdown: string; name: string; mimeType: string; size: number };
type Temporary = { path: string; name: string; mimeType: string; size: number; temp: true };

/**
 * Keeps a file an agent made or downloaded in its chat's blob folder and returns its path and a link for the answer
 *
 * Use for every file that must outlive the turn: a generated picture, speech, a report, a download. Scratch folders
 * are cleaned and links to them die; a file given here stays. Pass `path` of an existing local file (it is copied,
 * the original is not touched) or `bytes` with a `name`. Put `markdown` into the answer to show the file to the
 * person. The same content kept again in one chat returns the file already there. The model does not see the file
 * by this call; open it with read when it has to be looked at.
 *
 * With `temp: true` the file is only needed for a while (a screenshot to look at): it goes to the temporary blob
 * folder, is deleted 7 days later and gets no id, link or markdown, because a link would die with it. Only `path`
 * comes back. To keep such a file after all, call this again with its path and without temp.
 * @param opts.path Local file to keep; a relative path is taken from the agent's workspace.
 * @param opts.bytes File content, instead of path; needs name.
 * @param opts.name Readable name with extension. Defaults to the name in path.
 * @param opts.agentId Chat the file belongs to; defaults to the calling agent.
 * @param opts.temp Store for a week only, with no link for the answer. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { temp: true }): Promise<Temporary>;
export default function (ctx: Context, session: Session | null, opts: Opts & { temp?: false }): Promise<Kept>;
export default async function (ctx: Context, session: Session | null, opts: Opts): Promise<Kept | Temporary> {
    const { basename } = await import("node:path");
    const { stat } = await import("node:fs/promises");
    const MAX = 500 * 1024 * 1024;
    const agentId = String(opts.agentId ?? session?.agent?.id ?? session?.agentId ?? "");
    // A temporary file made outside a chat goes to the folder `shared`; a kept one must have a chat to be served from.
    if (!agentId && !opts.temp) throw new Error("attachments.add: agentId is required outside an agent's chat");
    if ((opts.path === undefined) === (opts.bytes === undefined)) throw new Error("attachments.add: pass either path or bytes");
    if (opts.bytes !== undefined && !opts.name) throw new Error("attachments.add: bytes need a name");
    // Through JSON (a background eval) bytes arrive as a plain object.
    if (opts.bytes !== undefined && !(opts.bytes instanceof Uint8Array)) throw new Error("attachments.add: bytes must be a Uint8Array; from a background eval pass path");
    const source = opts.path === undefined ? undefined : ctx.fns.workspace.resolve({ path: opts.path });
    if (source !== undefined) {
        // stat, not exists: a folder or a pipe is not a file to keep, and the error says so.
        const info = await stat(source).catch(() => null);
        if (!info) throw new Error(`attachments.add: no such file: ${opts.path}`);
        if (!info.isFile()) throw new Error(`attachments.add: not a file: ${opts.path}`);
    }
    const size = source !== undefined ? Bun.file(source).size : opts.bytes!.byteLength;
    if (!size) throw new Error("attachments.add: the file is empty");
    if (size > MAX) throw new Error("attachments.add: the file is over 500 MB");
    // A kept file is served through its chat, so the chat must exist; a temporary one only names its folder by it.
    if (!opts.temp && !(await ctx.fns.procs.db.select({ sql: "SELECT 1 FROM agents WHERE id = ?", params: [agentId] }) as any[]).length)
        throw new Error(`attachments.add: no such chat: ${agentId}`);
    const name = String(opts.name ?? basename(source!)).replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 240);
    const mimeType = Bun.file(name).type.split(";")[0]!.toLowerCase() || "application/octet-stream";
    // A file given by path is copied and hashed as a stream: up to 500 MB must not land in the server's memory.
    const content = source !== undefined ? { path: source } : { bytes: opts.bytes! };

    if (opts.temp) {
        const blob = await ctx.fns.blobs.put({ ...content, name, agentId: agentId || undefined, temp: true });
        return { path: blob.path, name, mimeType, size: blob.size, temp: true };
    }

    const hasher = new Bun.CryptoHasher("sha256");
    if (source !== undefined) for await (const chunk of Bun.file(source).stream()) hasher.update(chunk);
    else hasher.update(opts.bytes!);
    const known = (await ctx.fns.procs.db.select({
        sql: "SELECT id, blob_key, size_bytes FROM attachments WHERE agent_id = ? AND blob_hash = ? AND original_name = ? AND kind = 'made' AND blob_key IS NOT NULL LIMIT 1",
        params: [agentId, hasher.digest("hex"), name],
    }) as any[])[0];
    const kept = known ? await ctx.fns.blobs.path({ key: String(known.blob_key) }) : "";
    if (known && await Bun.file(kept).exists()) return result(String(known.id), kept, Number(known.size_bytes));

    // The row takes hash and size from what was stored: the original may have changed since it was hashed above.
    const blob = await ctx.fns.blobs.put({ ...content, name, agentId });
    const id = crypto.randomUUID();
    await ctx.fns.attachments.commitUploads({ agentId, messageIdx: null, uploads: [{
        ref: { type: "document_ref", attachmentId: id, fileName: name, mimeType, size: blob.size },
        pending: { hash: blob.hash, storagePath: blob.path, blobKey: blob.key, kind: "made", extractedText: null },
    }] });
    return result(id, blob.path, blob.size);

    function result(id: string, path: string, size: number): Kept {
        const url = `/attachments/${encodeURIComponent(agentId)}/${id}`;
        const label = name.replace(/[\[\]\\]/g, "\\$&");
        return { id, path, url, markdown: `${mimeType.startsWith("image/") ? "!" : ""}[${label}](${url})`, name, mimeType, size };
    }
}
