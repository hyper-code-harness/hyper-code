/**
 * Tool entry for `compactSelf`: hands the calling agent's context over as a stage summary
 * @param opts.state Where things stand: results, decisions, what changed in the world.
 * @param opts.next What comes next.
 * @param opts.keep Indices to keep verbatim.
 * @param opts.constraints The person's requests and limits that must keep applying.
 */
export default async function (ctx: Context, session: Session | null, opts: {
    /** Where things stand: results, decisions, what changed in the world. */ state: string;
    /** What comes next. */ next?: string;
    /** Indices to keep verbatim. */ keep?: number[];
    /** The person's requests and limits that must keep applying. */ constraints?: string;
}): Promise<string> {
    const agentId = (session?.agent?.scratchpad as any)?.sleepFor ?? session?.agent?.id ?? session?.agentId;
    if (!agentId) return "Error: compactSelf needs a calling agent";
    const r: any = await ctx.fns.agent.compactSelf({ agentId, ...opts });
    if (!r.ok) return `Refused: ${r.reason}. Nothing changed.`;
    return `Handed over #${r.from}–#${r.to} (${Math.round(r.tokens / 1000)}K) in ${r.cleanup}. From the next request it reads as your hand-off; originals: recall("#${r.from}-#${r.to}").`;
}
