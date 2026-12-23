type Way = "read" | "ask" | "withChat";

/**
 * Resolve compact attachment refs into provider-ready content blocks
 *
 * Loads attachment bytes immediately before an LLM request. Images a person attached become a description with a thumbnail and the list of ways to open them (images.describe); refs from before that become inline image blocks, PDFs become native document blocks with extracted-text fallback, and text files become bounded manifests.
 * @param opts.messages Canonical transcript messages containing compact attachment refs.
 * @param opts.ways Ways to look closer that work for this chat's model; an empty list leaves the description alone. @default ["read", "ask", "withChat"]
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Canonical transcript messages containing compact attachment refs. */
        messages: any[];
        /** What this chat's model can really do with an image; only these are offered. @default ["read", "ask", "withChat"] */
        ways?: Way[];
    },
): Promise<any[]> {
    const messages = JSON.parse(JSON.stringify(opts.messages));
    const ways = opts.ways ?? ["read", "ask", "withChat"];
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
        if (thumbnails && ways.length) out.push({ type: "text", text: choices(ways) });
        message.content = out;
    }
    return messages;
}

// Once per message, after its last image: the agent decides itself what each image is worth.
function choices(ways: Way[]): string {
    const lines = [
        ...(ways.includes("read") ? [
            `- read({ host: "local", path, size }) — see the whole image here, longest side in pixels`,
            `- read({ host: "local", path, crop: { x, y, width, height, of: 400 } }) — see a part in full detail; the numbers are pixels of the thumbnail. Without \`of\` they are pixels of the original`,
        ] : []),
        ...(ways.includes("ask") ? [`- eval: ctx.fns.images.ask({ images: [{ path, size?, crop? }], question, model? }) — a separate request that sees only these images and your question; returns text. Costs the image once (1200 px unless size says otherwise)`] : []),
        ...(ways.includes("withChat") ? [`- eval: ctx.fns.images.ask({ images, question, withChat: true }) — the same, but it also knows this chat; costs one more reading of the whole chat from the cache`] : []),
    ];
    return `You decide what to do with the images above. If the thumbnail already answers the question, just answer. Small text and fine details need a closer look:\n${lines.join("\n")}\n`
        + (ways.includes("read") ? "An image opened with read stays in this chat and is paid for in every later request: good when you will come back to it. " : "")
        + (ways.includes("ask") ? "images.ask leaves only text here: good for many images or a single question." : "");
}
