/**
 * Link persisted upload metadata to its chat message
 *
 * Commits pending upload records after the user message index is allocated. Use immediately after appendMessage succeeds.
 * An upload that belongs to no message yet (a file attached to a plan task, session.attachToTask) is committed with a null index.
 * @param opts.agentId Owning agent identifier.
 * @param opts.messageIdx Allocated user message index; null for an upload kept outside the transcript (a plan task).
 * @param opts.uploads Pending uploads returned by attachments.saveUploads.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Owning agent identifier. */
        agentId: string;
        /** Allocated user message index; null for an upload kept outside the transcript (a plan task). */
        messageIdx: number | null;
        /** Pending uploads returned by attachments.saveUploads. */
        uploads: Array<{ ref: types.tools.Content; pending: Record<string, any> }>;
    },
): Promise<{ count: number }> {
    let count = 0;
    for (const item of opts.uploads) {
        const ref: any = item.ref;
        const pending: any = item.pending;
        if (!ref?.attachmentId || !pending?.storagePath) continue;
        await ctx.fns.procs.db.run({
            // blob_key is what readers use (attachments.path); the absolute path stays for rows read by older code.
            sql: "INSERT INTO attachments(id,agent_id,message_idx,blob_hash,storage_path,blob_key,original_name,mime_type,size_bytes,kind,extracted_text,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            params: [ref.attachmentId, opts.agentId, opts.messageIdx, pending.hash, pending.storagePath, pending.blobKey ?? null, ref.fileName, ref.mimeType, ref.size, pending.kind, pending.extractedText, Date.now()],
        });
        count++;
    }
    return { count };
}
