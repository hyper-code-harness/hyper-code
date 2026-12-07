/** Tool entry for `folds`: lists the calling agent's active folds. */
export default async function (ctx: Context, session: Session | null, _opts: {}): Promise<string> {
    // A sleep turn runs in a hidden fork and tidies its parent: act on the parent.
    const agentId = (session?.agent?.scratchpad as any)?.sleepFor ?? session?.agent?.id ?? session?.agentId;
    if (!agentId) return "Error: folds needs a calling agent";
    const list = await ctx.fns.agent.folds({ agentId });
    return list.length ? list.map((f) => `${f.range} · ${f.cleanup} · ${Math.round(f.tokens / 1000)}K · ${f.summary.replace(/\s+/g, " ").slice(0, 200)}${f.lesson ? ` · lesson: ${f.lesson}` : ""}${f.constraints ? ` · constraints: ${f.constraints}` : ""}`).join("\n") : "no folds";
}
