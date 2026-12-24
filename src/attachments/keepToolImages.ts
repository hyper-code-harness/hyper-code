/**
 * Stores the images of a tool result as files and returns the result with short refs in their place
 *
 * Use where a tool result is written to its message row. Each image part becomes a file in the chat's blob folder
 * (blobs.put), a row in `attachments` (kind `tool`) and an `image_ref` part marked `view: "shown"`;
 * attachments.resolveContent turns the ref back into the very same image for every later request, so the model sees
 * no difference while the message row stays small. The same picture kept again in one chat is one file. A part that
 * is not a PNG, JPEG, GIF or WebP image, or that cannot be stored, is returned as it came: a tool result is never lost.
 * @param opts.agentId Chat the tool ran in.
 * @param opts.messageIdx Index of the message row that holds the tool result.
 * @param opts.tool Name of the tool; it starts the file name.
 * @param opts.source Path or name of what the tool looked at, for a readable file name.
 * @param opts.content Content parts the tool returned.
 * @param opts.now Time that names the file, in epoch milliseconds; an older message keeps its own date. Defaults to now.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Chat the tool ran in. */
    agentId: string;
    /** Index of the message row that holds the tool result. */
    messageIdx: number;
    /** Name of the tool; it starts the file name. */
    tool: string;
    /** Path or name of what the tool looked at, for a readable file name. */
    source?: string;
    /** Content parts the tool returned. */
    content: types.tools.Content[];
    /** Time that names the file, in epoch milliseconds; defaults to now. */
    now?: number;
}): Promise<types.tools.Content[]> {
    const { basename, extname } = await import("node:path");
    const { createHash } = await import("node:crypto");
    const out: types.tools.Content[] = [];
    for (const part of Array.isArray(opts.content) ? opts.content : []) {
        const kind = part?.type === "image" && typeof part.data === "string" ? /^image\/(png|jpeg|gif|webp)$/.exec(String(part.mimeType))?.[1] : undefined;
        if (part?.type !== "image" || !kind) { out.push(part); continue; }
        try {
            const bytes = Buffer.from(part.data, "base64");
            // The file must give back exactly the text that was sent, or the next request would differ from this one.
            if (!bytes.length || bytes.toString("base64") !== part.data) { out.push(part); continue; }
            const hash = createHash("sha256").update(bytes).digest("hex");
            const ext = kind === "jpeg" ? "jpg" : kind;
            const stem = opts.source ? basename(opts.source, extname(opts.source)) : "";
            const fileName = `${[opts.tool, stem].filter(Boolean).join("-") || "image"}.${ext}`.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 240);
            // The same picture opened again in this chat is one file.
            const known = await ctx.fns.procs.db.select({ sql: "SELECT blob_key FROM attachments WHERE agent_id = ? AND blob_hash = ? AND blob_key IS NOT NULL LIMIT 1", params: [opts.agentId, hash] }) as any[];
            let blobKey = known[0]?.blob_key ? String(known[0].blob_key) : "";
            let storagePath = blobKey ? await ctx.fns.blobs.path({ key: blobKey }).catch(() => "") : "";
            if (!storagePath || !await Bun.file(storagePath).exists()) ({ key: blobKey, path: storagePath } = await ctx.fns.blobs.put({ bytes, name: fileName, ext, agentId: opts.agentId, now: opts.now }));
            const ref: types.tools.Content = {
                type: "image_ref", attachmentId: crypto.randomUUID(), fileName, mimeType: part.mimeType, size: bytes.length,
                ...(Number(part.width) > 0 && Number(part.height) > 0 ? { width: Number(part.width), height: Number(part.height) } : {}), view: "shown",
            };
            await ctx.fns.attachments.commitUploads({ agentId: opts.agentId, messageIdx: opts.messageIdx, uploads: [{ ref, pending: { hash, storagePath, blobKey, kind: "tool", extractedText: null } }] });
            out.push(ref);
        } catch (error: any) {
            ctx.fns.procs.log.warn({ event: "attachments.tool-image-kept-inline", tool: opts.tool, agentId: opts.agentId, msg: String(error?.message ?? error).slice(0, 200) });
            out.push(part);
        }
    }
    return out;
}
