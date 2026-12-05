// A chat answer is rendered from its Markdown every time it is shown, except the blocks whose picture depends on the
// world (```svg tsx, ```vega-lite eval, a chart over a file, ```duckdb): those run ONCE, when the answer is written,
// with the agent's session, and the answer keeps their HTML. Showing it later never runs the code again.

/** Largest HTML kept for one snapshot block; a bigger one is not stored and the block shows as code. */
const MAX_SNAPSHOT_BYTES = 500_000;

/**
 * Renders the snapshot blocks of a Markdown answer once and returns their HTML by block hash, to store with the answer.
 *
 * Only blocks whose renderer declares them a snapshot run. A block that fails, or whose HTML is over 500 KB, is left out:
 * the chat then shows its code marked "no snapshot". Call it with the agent's session (agent.run's ctx), so data
 * paths resolve against the agent's workspace.
 * @param opts.source Markdown text of the answer.
 */
export default async function (ctx: Context, session: Session | null, opts: { source: string }): Promise<Record<string, string>> {
    const fences = (ctx.state as any)?.markdown?.fences as types.markdown.State["fences"] ?? {};
    const out: Record<string, string> = {};
    for (const block of ctx.fns.markdown.fenceBlocks({ source: opts.source })) {
        if (!block.snapshot || out[block.hash] !== undefined) continue;
        try {
            const html = await fences[block.lang]!.render(ctx, session, { source: block.source, lang: block.lang, info: block.info });
            if (typeof html === "string" && html && html.length <= MAX_SNAPSHOT_BYTES) out[block.hash] = html;
        } catch {
            continue;
        }
    }
    return out;
}
