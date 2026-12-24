/**
 * Keeps a file an agent made or downloaded in its chat's blob folder and returns its path and a link for the answer
 *
 * Use for every file that must outlive the turn: a screenshot, a generated picture, speech, a report, a download.
 * Scratch folders are cleaned and links to them die; a file given here stays. Pass `path` of an existing local file
 * (it is copied, the original is not touched) or `bytes` with a `name`. Put `markdown` into the answer to show the
 * file to the person. The same content kept again in one chat returns the file already there. The model does not
 * see the file by this call; open it with read when it has to be looked at.
 * @param opts.path Local file to keep; a relative path is taken from the agent's workspace.
 * @param opts.bytes File content, instead of path; needs name.
 * @param opts.name Readable name with extension. Defaults to the name in path.
 * @param opts.agentId Chat the file belongs to; defaults to the calling agent.
 */
export default async function (ctx: Context, session: Session | null, opts: {
    /** Local file to keep; a relative path is taken from the agent's workspace. */
    path?: string;
    /** File content, instead of path; needs name. */
    bytes?: Uint8Array;
    /** Readable name with extension. Defaults to the name in path. */
    name?: string;
    /** Chat the file belongs to; defaults to the calling agent. */
    agentId?: string;
}): Promise<{ id: string; path: string; url: string; markdown: string; name: string; mimeType: string; size: number }> {
    const { basename } = await import("node:path");
    const { createHash } = await import("node:crypto");
    const MAX = 500 * 1024 * 1024;
    const agentId = String(opts.agentId ?? session?.agent?.id ?? "");
    if (!agentId) throw new Error("attachments.add: agentId is required outside an agent's chat");
    if ((opts.path === undefined) === (opts.bytes === undefined)) throw new Error("attachments.add: pass either path or bytes");
    if (opts.bytes && !opts.name) throw new Error("attachments.add: bytes need a name");
    let bytes = opts.bytes;
    if (opts.path !== undefined) {
        const file = Bun.file(ctx.fns.workspace.resolve({ path: opts.path }));
        if (!await file.exists()) throw new Error(`attachments.add: no such file: ${opts.path}`);
        if (file.size > MAX) throw new Error("attachments.add: the file is over 500 MB");
        bytes = new Uint8Array(await file.arrayBuffer());
    }
    if (!bytes?.byteLength) throw new Error("attachments.add: the file is empty");
    if (bytes.byteLength > MAX) throw new Error("attachments.add: the file is over 500 MB");
    const name = String(opts.name ?? basename(opts.path!)).replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 240);
    const mimeType = Bun.file(name).type.split(";")[0]!.toLowerCase() || "application/octet-stream";
    const hash = createHash("sha256").update(bytes).digest("hex");
    const size = bytes.byteLength;

    const known = (await ctx.fns.procs.db.select({
        sql: "SELECT id, blob_key FROM attachments WHERE agent_id = ? AND blob_hash = ? AND original_name = ? AND kind = 'made' AND blob_key IS NOT NULL LIMIT 1",
        params: [agentId, hash, name],
    }) as any[])[0];
    const kept = known ? await ctx.fns.blobs.path({ key: String(known.blob_key) }) : "";
    if (known && await Bun.file(kept).exists()) return result(String(known.id), kept);

    const blob = await ctx.fns.blobs.put({ bytes, name, agentId });
    const id = crypto.randomUUID();
    await ctx.fns.attachments.commitUploads({ agentId, messageIdx: null, uploads: [{
        ref: { type: "document_ref", attachmentId: id, fileName: name, mimeType, size },
        pending: { hash, storagePath: blob.path, blobKey: blob.key, kind: "made", extractedText: null },
    }] });
    return result(id, blob.path);

    function result(id: string, path: string) {
        const url = `/attachments/${encodeURIComponent(agentId)}/${id}`;
        const label = name.replace(/[\[\]\\]/g, "\\$&");
        return { id, path, url, markdown: `${mimeType.startsWith("image/") ? "!" : ""}[${label}](${url})`, name, mimeType, size };
    }
}
