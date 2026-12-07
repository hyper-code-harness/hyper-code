/**
 * Tool entry for `fold`: folds a finished piece of the calling agent's own context into a lesson
 * @param opts.from First idx, or "turn" / "task".
 * @param opts.to Last idx; default the last closed step.
 * @param opts.lesson What to keep, including what changed in the world.
 * @param opts.constraints The person's requests and limits that must keep applying.
 * @param opts.unverified Claims in the lesson that were not checked.
 */
export default async function (ctx: Context, session: Session | null, opts: {
    /** First idx, or "turn" / "task". */ from: number | string;
    /** Last idx; default the last closed step. */ to?: number;
    /** What to keep, including what changed in the world. */ lesson: string;
    /** The person's requests and limits that must keep applying. */ constraints?: string;
    /** Claims in the lesson that were not checked. */ unverified?: string;
}): Promise<string> {
    // A sleep turn runs in a hidden fork and tidies its parent: act on the parent.
    const agentId = (session?.agent?.scratchpad as any)?.sleepFor ?? session?.agent?.id ?? session?.agentId;
    if (!agentId) return "Error: fold needs a calling agent";
    const r: any = await ctx.fns.agent.fold({ agentId, ...opts });
    if (!r.ok) return `Refused: ${r.reason}. Nothing changed.`;
    return `Folded #${r.from}–#${r.to} (${Math.round(r.tokens / 1000)}K) into ${r.cleanup}. From the next request it reads as the lesson; originals: recall("#${r.from}-#${r.to}").`;
}
