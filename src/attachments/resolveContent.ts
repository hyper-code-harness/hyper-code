/**
 * Resolve compact attachment refs into provider-ready content blocks
 *
 * Loads attachment bytes immediately before an LLM request. Images a person attached become a name, a size, a path and a thumbnail (images.describe); images a tool returned and refs from before that become inline image blocks, PDFs become native document blocks with extracted-text fallback, and text files become bounded manifests.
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
    // The files are on this machine; a chat that works on another one has to be told, or read looks there.
    const remote = !!(session as any)?.agent?.workspaceHost;
    // One query for the whole request: a chat with fifty attached files asked fifty times before.
    const ids = [...new Set(messages.flatMap((message: any) => Array.isArray(message?.content) ? message.content : [])
        .filter((part: any) => part?.type === "image_ref" || part?.type === "document_ref").map((part: any) => String(part.attachmentId)))];
    const rows = new Map<string, any>();
    if (ids.length) for (const row of await ctx.fns.procs.db.select({ sql: `SELECT * FROM attachments WHERE id IN (${ids.map(() => "?").join(",")})`, params: ids }) as any[]) rows.set(String(row.id), row);
    for (const message of messages) {
        if (!Array.isArray(message?.content)) continue;
        const out: any[] = [];
        let images = 0;
        for (const part of message.content) {
            if (part?.type !== "image_ref" && part?.type !== "document_ref") { out.push(part); continue; }
            const row = rows.get(String(part.attachmentId));
            if (part.type === "image_ref") images++;
            const path = row ? await ctx.fns.attachments.path({ row }).catch(() => "") : "";
            if (!path || !await Bun.file(path).exists()) { out.push({ type: "text", text: `[Attachment unavailable: ${part.fileName}]` }); continue; }
            const fileName = String(row.original_name ?? row.file_name);
            const label = `[Attached file: ${fileName}\nMIME: ${row.mime_type}\nSize: ${row.size_bytes} bytes\nLocal path: ${path}]`;
            if (part.type === "image_ref" && part.view === "shown") {
                // An image a tool returned: the file holds exactly the bytes the model was given, so every request repeats them.
                const data = Buffer.from(await Bun.file(path).arrayBuffer()).toString("base64");
                out.push({ type: "image", data, mimeType: String(row.mime_type), ...(Number(part.width) > 0 && Number(part.height) > 0 ? { width: Number(part.width), height: Number(part.height) } : {}) });
            } else if (part.type === "image_ref" && part.view === "described") {
                // A thumbnail that cannot be made must not fail the whole request: the agent still gets the path.
                try {
                    const seen = await ctx.fns.images.describe({ path, fileName, bytes: Number(row.size_bytes), width: Number(part.width), height: Number(part.height), index: images, remote });
                    out.push(...seen.parts);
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
        message.content = out;
    }
    return messages;
}
