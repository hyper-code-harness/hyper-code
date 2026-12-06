// Codex subscription models compact on the server: the transcript goes to the
// Responses endpoint with a compaction_trigger and comes back as an opaque,
// encrypted checkpoint that toCodexInput replays as {type:"compaction"}.
// The compaction request itself must fit the model's window: a transcript larger
// than that (one agent reached 12.8M tokens) failed every attempt and left the
// agent unable to run at all. As in codex-rs compact.rs, the oldest items are
// dropped until it fits — first by a size budget, then one by one on overflow.

const OVERFLOW = /context_length_exceeded|request_too_large|prompt is too long|exceeds the context|exceeded model token limit|maximum context length|\b413\b/i;
const CHARS_PER_TOKEN = 3;

/**
 * Compacts a Codex transcript into a native encrypted server checkpoint.
 * @param opts.model Codex model identifier.
 * @param opts.messages Effective transcript to compact.
 */
export default async function (ctx: Context, _session: Session | null, opts: Parameters<types.compaction.Compactor>[2]): Promise<types.compaction.CompactionResult> {
    const instructions = opts.instructions + (opts.focus?.trim() ? "\n\nCompaction focus instructions: " + opts.focus.trim() : "");
    const window = ctx.fns.compaction.contextWindow({ model: opts.model }) ?? 272_000;
    const budget = Math.floor(window * CHARS_PER_TOKEN * 0.8);
    // Never start on a tool result whose call was dropped: the endpoint rejects the orphan.
    const trimHead = (list: any[]) => { let i = 0; while (i < list.length - 1 && list[i]?.role === "tool") i++; return list.slice(i); };
    let messages = opts.messages;
    const sizes = messages.map((m) => JSON.stringify(m).length);
    let size = sizes.reduce((s, n) => s + n, 0);
    let start = 0;
    while (start < messages.length - 1 && size > budget) size -= sizes[start++]!;
    messages = trimHead(messages.slice(start));
    for (;;) {
        opts.signal?.throwIfAborted();
        try {
            const checkpoint = await ctx.fns.llm.compactCodex({ model: opts.model, sessionId: opts.sessionId, instructions, messages, signal: opts.signal });
            return {
                message: { role: "user", content: JSON.stringify(checkpoint.item), message_type: "codex_compaction" },
                summary: `Native Codex server checkpoint · ${checkpoint.responseId}`,
            };
        } catch (error: any) {
            if (!OVERFLOW.test(String(error?.message ?? error)) || messages.length <= 1) throw error;
            // A tenth at a time: one item per failed request is hundreds of requests on a huge transcript.
            messages = trimHead(messages.slice(Math.max(1, Math.floor(messages.length / 10))));
            ctx.fns.procs.log.warn({ event: "compaction.codex-overflow-trim", msg: `dropped oldest items, ${messages.length} left` });
        }
    }
}
