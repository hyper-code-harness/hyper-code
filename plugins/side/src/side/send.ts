/**
 * Hand an answered side question to the host agent as an ordinary message from the person.
 *
 * Use from the "Send to agent" button of a `btw` block when the side answer should become part of the main
 * conversation after all: the host gets the question and the answer as one user message and takes a turn.
 * @param opts.sideId The side question's fork.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** The side question's fork. */
        sideId: string;
    },
): Promise<{ agentId: string; messageIdx: number }> {
    const sideId = String(opts.sideId ?? "").trim();
    const side: any = await ctx.fns.agent.getLive({ id: sideId, touch: false });
    const mark = side?.scratchpad?.side;
    if (!mark?.hostId) throw new Error(`side.send: ${sideId || "(empty)"} is not a side question`);
    const events = await ctx.fns.session.getEvents({ id: mark.hostId, fromIdx: mark.eventIdx, limit: 1 });
    const block: any = events[0];
    const answer = String(block?.answer ?? "").trim();
    if (!answer) throw new Error("side.send: the side question has no answer yet");
    const quoted = mark.quote ? String(mark.quote).split("\n").map((line: string) => line.trim() ? `> ${line}` : ">").join("\n") + "\n\n" : "";
    const text = `By the way — I asked aside:\n\n${quoted}${mark.question}\n\nThe answer:\n\n${answer}`;
    const out: any = await ctx.fns.agent.submitMessage({ agentId: mark.hostId, text, debounceMs: 0 });
    return { agentId: mark.hostId, messageIdx: Number(out?.messageIdx ?? -1) };
}
