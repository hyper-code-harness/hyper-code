/**
 * Tool entry for `unfold`: brings a folded piece of the calling agent's context back in full
 * @param opts.target `#from-#to`, `#idx` or `cl-<id>`.
 */
export default async function (ctx: Context, session: Session | null, opts: {
    /** `#from-#to`, `#idx` or `cl-<id>`. */ target: string;
}): Promise<string> {
    const agentId = (session?.agent?.scratchpad as any)?.sleepFor ?? session?.agent?.id ?? session?.agentId;
    if (!agentId) return "Error: unfold needs a calling agent";
    const r: any = await ctx.fns.agent.unfold({ agentId, target: opts.target });
    if (!r.ok) return `Refused: ${r.reason}. Nothing changed.`;
    return `Unfolded ${r.unfolded.join(", ")} (${Math.round(r.tokens / 1000)}K): from the next request you see the originals in full again.`;
}
