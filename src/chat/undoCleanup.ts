/**
 * Undoes one self-compaction cleanup from its card: its folds stop applying, the rows come back in full from the next request
 * @param opts.agentId Agent the cleanup belongs to.
 * @param opts.cleanupId Cleanup id.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Agent the cleanup belongs to. */ agentId: string;
    /** Cleanup id. */ cleanupId: number;
}): Promise<Response> {
    await ctx.fns.agent.undoCleanup({ agentId: String(opts.agentId), cleanupId: Number(opts.cleanupId) });
    return new Response("", { status: 200, headers: { "HX-Refresh": "true" } });
}
