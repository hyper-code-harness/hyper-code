/**
 * Turn an answered side question into an ordinary chat the person can keep talking to.
 *
 * Use from the "Continue in chat" button of a `btw` block: the archived fork comes back, shows in the rail and is
 * opened. Its transcript is the host's up to the question plus the question and its answer.
 * @param opts.sideId The side question's fork.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** The side question's fork. */
        sideId: string;
    },
): Promise<{ agentId: string }> {
    const sideId = String(opts.sideId ?? "").trim();
    const side: any = await ctx.fns.agent.getLive({ id: sideId, touch: false });
    if (!side?.scratchpad?.side) throw new Error(`side.continue: ${sideId || "(empty)"} is not a side question`);
    await ctx.fns.session.unarchive({ id: sideId });
    const title = String(side.title ?? "").replace(/^btw:\s*/, "") || sideId;
    await ctx.fns.procs.db.run({ sql: "UPDATE agents SET visibility = 'nav', title = ?, updated_at = ? WHERE id = ?", params: [title, Date.now(), sideId] });
    side.visibility = "nav";
    side.title = title;
    ctx.fns.events.emitAgentsChanged({ agentId: sideId, reason: "side-continue" });
    return { agentId: sideId };
}
