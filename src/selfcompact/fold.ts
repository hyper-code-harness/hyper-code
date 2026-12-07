/**
 * Tool entry for `fold`: folds a finished piece of the calling agent's own context into a summary
 * @param opts.from First idx, or "turn" / "task".
 * @param opts.to Last idx; default the last closed step.
 * @param opts.summary What to keep, including what changed in the world.
 * @param opts.lesson What you learned that should outlive the piece.
 * @param opts.constraints The person's requests and limits that must keep applying.
 * @param opts.unverified Claims in the summary that were not checked.
 */
export default async function (ctx: Context, session: Session | null, opts: {
    /** First idx, or "turn" / "task". */ from: number | string;
    /** Last idx; default the last closed step. */ to?: number;
    /** What to keep, including what changed in the world. */ summary: string;
    /** The person's requests and limits that must keep applying. */ constraints?: string;
    /** What you learned that should outlive the piece. */ lesson?: string;
    /** Claims in the summary that were not checked. */ unverified?: string;
}): Promise<string> {
    // A sleep turn runs in a hidden fork and tidies its parent: act on the parent.
    const agentId = (session?.agent?.scratchpad as any)?.sleepFor ?? session?.agent?.id ?? session?.agentId;
    if (!agentId) return "Error: fold needs a calling agent";
    const r: any = await ctx.fns.agent.fold({ agentId, ...opts });
    if (!r.ok) return `Refused: ${r.reason}. Nothing changed.`;
    const head = r.from === r.to ? `[#${r.from} · ${Math.round(r.tokens / 1000)}K → summarized · ${r.cleanup}]` : `[#${r.from}–#${r.to} folded · ${r.cleanup} · ${Math.round(r.tokens / 1000)}K]`;
    return `Folded #${r.from}–#${r.to} (${Math.round(r.tokens / 1000)}K) into ${r.cleanup}. From the next request you will see only:\n${head} ${String(opts.summary).trim().slice(0, 200)}${String(opts.summary).trim().length > 200 ? "…" : ""}\nOriginals: recall("#${r.from}-#${r.to}"); back in full: unfold("#${r.from}-#${r.to}").`;
}
