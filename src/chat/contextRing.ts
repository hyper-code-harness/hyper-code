/**
 * Draws the context ring of a chat: how full the model's context window was on the last request.
 *
 * Grey up to 70 %, amber to 90 %, red beyond; the tooltip gives the exact numbers and a click opens the
 * compact form. Without a known window it shows the token count alone. Empty before the first answer. Reads the
 * agent and the usage of its last answer; the ring itself is drawn by chat.contextRingDraw.
 * @param opts.agentId Agent whose context is measured.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Agent whose context is measured. */
    agentId: string;
}): Promise<string> {
    const id = String(opts.agentId ?? "");
    const agent = (ctx.state as any).agent?.[id] ?? await ctx.fns.session.load({ id });
    if (!agent) return "";
    const last = ((await ctx.fns.procs.db.select({
        sql: "SELECT payload FROM events WHERE agent_id = ? AND type = 'assistant' ORDER BY idx DESC LIMIT 1",
        params: [id],
    })) as any[])[0];
    let usage: any = null;
    try { usage = last ? JSON.parse(last.payload).usage ?? null : null; } catch { usage = null; }
    const used = usage ? Number(usage.prompt_tokens ?? 0) + Number(usage.completion_tokens ?? 0) : 0;
    if (!used) return "";
    return ctx.fns.chat.contextRingDraw({ agentId: id, used, window: ctx.fns.compaction.contextWindow({ model: String(agent.model) }) });
}
