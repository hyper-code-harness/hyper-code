/**
 * Tool entry for `recall`: reads the calling agent's own history by one short query
 * @param opts.query `#idx`, `#idx:offset`, `#from-#to`, `cl-<id>`, or text to search.
 */
export default async function (ctx: Context, session: Session | null, opts: {
    /** `#idx`, `#idx:offset`, `#from-#to`, `cl-<id>`, or text to search. */ query: string;
}): Promise<string> {
    // A sleep turn runs in a hidden fork and tidies its parent: act on the parent.
    const agentId = (session?.agent?.scratchpad as any)?.sleepFor ?? session?.agent?.id ?? session?.agentId;
    if (!agentId) return "Error: recall needs a calling agent";
    return await ctx.fns.agent.recall({ agentId, query: opts.query });
}
