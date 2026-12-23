const LIMIT = 6_000;

/** Keep small tool outputs inline and store larger outputs as immutable result files.
 * Returns bounded transcript content and, only after a successful write, its structured
 * reference. Callers must persist result_ref alongside content so readResult can authorize
 * retrieval. Storage failures return an explicit unavailable notice without a reference.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent that owns the tool output and the stored result file. */
        agent: types.agent.Agent;
        /** Complete tool output; outputs up to 6000 JavaScript characters remain inline. */
        output: string;
        /** Tool name; bash previews retain the tail, other tools retain the head. */
        kind: string;
        /** Longest output kept inline, from the tool's declaration (`inlineLimit`). @default 6000 @minimum 1 @maximum 200000 */
        inlineLimit?: number;
        /** Full pre-transformation output retained when an after-tool hook modified the tool output. */
        rawOutput?: string;
        /** Pre-stored immutable reference for rawOutput when already written by tools.call. */
        rawResultRef?: types.agent.ResultRef;
    },
): Promise<{ content: string; result_ref?: types.agent.ResultRef }> {
    const { agent, kind } = opts;
    const output = String(opts.output ?? "");
    const limit = Math.max(1, Math.min(200_000, Math.floor(Number(opts.inlineLimit ?? LIMIT)) || LIMIT));
    const fromTail = kind === "bash";

    if (opts.rawOutput !== undefined) {
        const rawOutput = String(opts.rawOutput);
        let result_ref = opts.rawResultRef;
        let storageError: string | undefined;
        if (!result_ref) {
            try {
                result_ref = await ctx.fns.resultStore.write({ ownerAgentId: agent.id, kind, text: rawOutput });
            } catch (error: unknown) {
                storageError = String(error instanceof Error ? error.message : error).slice(0, 300);
            }
        }
        const displayed = output.length <= limit ? output : (fromTail ? output.slice(-2500) : output.slice(0, 2500));
        if (!result_ref) {
            const reason = storageError ?? "unavailable";
            const note = `[full pre-hook output (${rawOutput.length} characters) was NOT saved: ${reason}; no retrieval reference is available.]`;
            return { content: fromTail ? `${note}\n${displayed}` : `${displayed}\n${note}` };
        }
        const note = `[full pre-hook output (${rawOutput.length} characters) saved. Read a bounded range with eval: ` +
            `await ctx.fns.agent.readResult({ id: ${JSON.stringify(result_ref.id)}, offset: 0, limit: 4000 })]`;
        return { content: fromTail ? `${note}\n${displayed}` : `${displayed}\n${note}`, result_ref };
    }

    if (output.length <= limit) return { content: output };

    const { preview, ref: result_ref, storageError } = await ctx.fns.resultStore.prepare({ownerAgentId:agent.id,kind,text:output,inlineLimit:limit,tail:fromTail});
    const label = `${fromTail ? "tail" : "head"} preview of ${output.length} characters`;
    if (!result_ref) {
        const reason = storageError ?? "unavailable";
        const note = `[${label} — result storage failed: ${reason}. Full output was NOT saved; no retrieval reference is available.]`;
        return { content: fromTail ? `${note}\n${preview}` : `${preview}\n${note}` };
    }
    const note = `[${label} — full output saved. Read a bounded range with eval: ` +
        `await ctx.fns.agent.readResult({ id: ${JSON.stringify(result_ref.id)}, offset: 0, limit: 4000 })]`;
    return { content: fromTail ? `${note}\n${preview}` : `${preview}\n${note}`, result_ref };
}
