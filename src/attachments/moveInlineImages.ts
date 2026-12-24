/**
 * Moves pictures stored as base64 inside old tool messages of one chat to files, leaving a short ref in the message
 *
 * Use once per chat for messages written before attachments.keepToolImages existed; call again with the returned
 * `next` until it is null. A message is changed only after its new content, read back from the disk through
 * attachments.resolveContent, equals the old one, so every later request to the model stays the same and its prompt
 * cache holds. The update applies only if the row still holds what was read. Pictures that cannot be kept as files
 * stay inline. A chat that runs, is queued or is being compacted is left alone (`busy`); the queue does not count for
 * an archived chat, the worker never starts it. The chat's update time does not change. For all chats at once use
 * attachments.moveAllInlineImages.
 * @param opts.agentId Chat whose messages are moved.
 * @param opts.after Look only at messages above this index. @default -1
 * @param opts.limit How many messages with pictures to look at in this call. @default 10 @minimum 1 @maximum 100
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Chat whose messages are moved. */
    agentId: string;
    /** Look only at messages above this index. @default -1 */
    after?: number;
    /** How many messages with pictures to look at in this call. @default 10 @minimum 1 @maximum 100 */
    limit?: number;
}): Promise<{ busy: boolean; moved: number; kept: Array<{ idx: number; why: string }>; freedChars: number; next: number | null }> {
    const { open } = await import("node:fs/promises");
    const { basename } = await import("node:path");
    const limit = Math.max(1, Math.min(100, Math.floor(opts.limit ?? 10)));
    const result = { busy: false, moved: 0, kept: [] as Array<{ idx: number; why: string }>, freedChars: 0, next: null as number | null };
    const isBusy = async () => !(await ctx.fns.procs.db.select({
        sql: `SELECT 1 FROM agents a WHERE a.id = ? AND a.run_state = 'idle' AND (a.next_run_at IS NULL OR a.archived_at IS NOT NULL)
              AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.agent_id = a.id AND j.runner IN ('compaction', 'sleep') AND j.status = 'running')`,
        params: [opts.agentId],
    })).length;
    const found = await ctx.fns.procs.db.select({
        sql: `SELECT idx FROM messages WHERE agent_id = ? AND idx > ? AND role = 'tool' AND left(content, 1) = '[' AND content LIKE '%"type":"image"%' ORDER BY idx LIMIT ?`,
        params: [opts.agentId, opts.after ?? -1, limit],
    }) as any[];
    for (const { idx: at } of found) {
        const idx = Number(at);
        if (await isBusy()) { result.busy = true; result.next = idx - 1; return result; }
        const [row] = await ctx.fns.procs.db.select({ sql: "SELECT content, ts, tool_call_id FROM messages WHERE agent_id = ? AND idx = ?", params: [opts.agentId, idx] }) as any[];
        if (!row) continue;
        const text = String(row.content);
        let parts: types.tools.Content[];
        try { parts = JSON.parse(text); } catch { continue; }
        if (!Array.isArray(parts) || !parts.some(part => part?.type === "image")) continue;
        const call = await toolCall(idx, String(row.tool_call_id ?? ""));
        const next = await ctx.fns.attachments.keepToolImages({
            agentId: opts.agentId, messageIdx: idx, tool: call.name, now: Number(row.ts) || undefined, content: parts,
            source: typeof call.args?.path === "string" ? basename(call.args.path) : undefined,
        });
        const refs = next.filter((part, i) => part !== parts[i]) as any[];
        if (!refs.length) { result.kept.push({ idx, why: "not a picture that can be kept as a file" }); continue; }
        try {
            const [back] = await ctx.fns.attachments.resolveContent({ messages: [{ role: "tool", content: next }] });
            if (!Bun.deepEquals(back.content, parts)) throw new Error("the stored files do not give back the same content");
            // The database row is about to lose the only other copy: the bytes must be on the disk, not in its cache.
            const files = await ctx.fns.procs.db.select({ sql: `SELECT blob_key, storage_path FROM attachments WHERE id IN (${refs.map(() => "?").join(",")})`, params: refs.map(ref => ref.attachmentId) }) as any[];
            for (const file of files) {
                const handle = await open(await ctx.fns.attachments.path({ row: file }), "r+");
                try { await handle.sync(); } finally { await handle.close(); }
            }
            const content = JSON.stringify(next);
            const changed = await ctx.fns.procs.db.run({ sql: "UPDATE messages SET content = ? WHERE agent_id = ? AND idx = ? AND content = ?", params: [content, opts.agentId, idx, text] });
            if (!changed.changes) throw new Error("the message changed meanwhile");
            await ctx.fns.session.markChanged({ id: opts.agentId, messages: idx });
            result.moved++;
            result.freedChars += text.length - content.length;
        } catch (error: any) {
            // The message is as it was; the files stay (nothing deletes blobs), their rows would point at nothing.
            await ctx.fns.procs.db.run({ sql: `DELETE FROM attachments WHERE id IN (${refs.map(() => "?").join(",")})`, params: refs.map(ref => ref.attachmentId) });
            result.kept.push({ idx, why: String(error?.message ?? error).slice(0, 200) });
        }
    }
    if (found.length === limit) result.next = Number(found.at(-1).idx);
    return result;

    // The call this message answers names the file: read-<name of the picture it opened>.
    async function toolCall(idx: number, id: string): Promise<{ name: string; args: any }> {
        const [row] = await ctx.fns.procs.db.select({
            sql: `SELECT c->>'name' AS name, c->'args' AS args FROM messages m, jsonb_array_elements(CASE WHEN jsonb_typeof(m.tool_calls) = 'array' THEN m.tool_calls ELSE '[]'::jsonb END) c
                  WHERE m.agent_id = ? AND m.role = 'assistant' AND m.idx < ? AND c->>'id' = ? ORDER BY m.idx DESC LIMIT 1`,
            params: [opts.agentId, idx, id],
        }) as any[];
        return { name: String(row?.name ?? "tool"), args: typeof row?.args === "string" ? JSON.parse(row.args) : row?.args };
    }
}
