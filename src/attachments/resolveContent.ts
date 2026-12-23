/**
 * Resolve compact attachment refs into provider-ready content blocks
 *
 * Loads attachment bytes immediately before an LLM request. Images a person attached become a description with a thumbnail and the list of ways to open them (images.describe); refs from before that become inline image blocks, PDFs become native document blocks with extracted-text fallback, and text files become bounded manifests.
 * @param opts.messages Canonical transcript messages containing compact attachment refs.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Canonical transcript messages containing compact attachment refs. */
        messages: any[];
    },
): Promise<any[]> {
    const messages = JSON.parse(JSON.stringify(opts.messages));
    for (const message of messages) {
        if (!Array.isArray(message?.content)) continue;
        const out: any[] = [];
        let images = 0, thumbnails = 0;
        for (const part of message.content) {
            if (part?.type !== "image_ref" && part?.type !== "document_ref") { out.push(part); continue; }
            const row = (await ctx.fns.procs.db.select({ sql: "SELECT * FROM attachments WHERE id=?", params: [part.attachmentId] }) as any[])[0];
            if (part.type === "image_ref") images++;
            if (!row || !await Bun.file(String(row.storage_path)).exists()) { out.push({ type: "text", text: `[Attachment unavailable: ${part.fileName}]` }); continue; }
            const path = String(row.storage_path), fileName = String(row.original_name ?? row.file_name);
            const label = `[Attached file: ${fileName}\nMIME: ${row.mime_type}\nSize: ${row.size_bytes} bytes\nLocal path: ${path}]`;
            if (part.type === "image_ref" && part.view === "described") {
                // A thumbnail that cannot be made must not fail the whole request: the agent still gets the path.
                try {
                    const seen = await ctx.fns.images.describe({ path, fileName, bytes: Number(row.size_bytes), width: Number(part.width), height: Number(part.height), index: images });
                    out.push(...seen.parts);
                    if (!seen.whole) thumbnails++;
                } catch (error: any) {
                    ctx.fns.procs.log.warn({ event: "attachments.describe-failed", attachmentId: part.attachmentId, msg: String(error?.message ?? error).slice(0, 200) });
                    out.push({ type: "text", text: label + "\nNo thumbnail; open it with read." });
                }
            } else if (part.type === "image_ref" && part.view === "file") {
                out.push({ type: "text", text: label + "\nThis image could not be decoded; inspect the file with tools." });
            } else if (part.type === "image_ref") {
                // Refs written before 2026-12-24 keep going whole: changing old messages would break the prompt cache.
                const data = Buffer.from(await Bun.file(path).arrayBuffer()).toString("base64");
                out.push(Buffer.byteLength(data) <= 4.5 * 1024 * 1024 ? { type: "image", data, mimeType: String(row.mime_type) } : { type: "text", text: label + "\nToo large for inline vision; inspect with tools." });
            } else if (String(row.mime_type) === "application/pdf" && Number(row.size_bytes) <= 20 * 1024 * 1024) {
                const data = Buffer.from(await Bun.file(path).arrayBuffer()).toString("base64");
                out.push({ type: "document", data, mimeType: "application/pdf", fileName, extractedText: row.extracted_text == null ? undefined : String(row.extracted_text), path });
            } else out.push({ type: "text", text: label + (row.extracted_text ? `\n\nContents:\n${String(row.extracted_text)}` : "\nUse tools to inspect this file.") });
        }
        if (thumbnails) out.push({ type: "text", text: CHOICES });
        message.content = out;
    }
    return messages;
}

// Once per message, after its last image: the agent decides itself what each image is worth.
const CHOICES = `You decide what to do with the images above; a thumbnail is not enough to read text or judge details:
- read({ host: "local", path, size }) — open the whole image here, longest side in pixels
- read({ host: "local", path, crop: { x, y, width, height } }) — open a part, in pixels of the original
- eval: ctx.fns.images.ask({ images: [{ path }], question }) — a separate request without this chat; optional model (Claude, Codex or OpenAI-compatible); returns text
- eval: ctx.fns.images.ask({ images, question, withChat: true }) — one request that knows this chat, on its model; returns text
An opened image stays in this chat and is paid for in every later request; an answer from images.ask is only text.`;
