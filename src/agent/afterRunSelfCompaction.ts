/**
 * Finishes self-compaction bookkeeping after a run: closes the open cleanup with the context size after it
 *
 * Called by agent.workerLoop once the run is finalized (background, never changes the outcome). With no open cleanup it
 * schedules the sleep turn instead (agent.scheduleSleep), which itself does nothing when the mode is off or growth is small. The size after is the provider's last count minus what the cleanup's folds took
 * out, plus the summaries — an estimate until the next request reports the real number.
 * @param opts.agentId Agent whose run finished.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose run finished. */
        agentId: string;
    },
): Promise<{ closed: string | null }> {
    const open = (await ctx.fns.procs.db.select({ sql: "SELECT id FROM agent_cleanups WHERE agent_id = ? AND status = 'open' AND reason <> 'sleep' ORDER BY id DESC LIMIT 1", params: [opts.agentId] }).catch(() => []) as any[])[0];
    if (!open) {
        // Nothing to close: if the context grew past X, tidy up in a pause instead (sleep turn).
        await ctx.fns.agent.scheduleSleep({ agentId: opts.agentId }).catch(() => undefined);
        return { closed: null };
    }
    const last = (await ctx.fns.procs.db.select({ sql: "SELECT usage, ts FROM messages WHERE agent_id = ? AND usage IS NOT NULL ORDER BY idx DESC LIMIT 1", params: [opts.agentId] }) as any[])[0];
    const u = last ? (typeof last.usage === "string" ? JSON.parse(last.usage) : last.usage) : {};
    const before = Number(u.prompt_tokens ?? u.input_tokens ?? 0) + Number(u.completion_tokens ?? u.output_tokens ?? 0);
    // Only folds made after the provider's last count: the run's later requests already went without the earlier ones,
    // so subtracting those again would count them twice (cl-4 closed at 0 that way).
    const folds = await ctx.fns.procs.db.select({ sql: "SELECT tokens, summary, constraints FROM agent_folds WHERE cleanup_id = ? AND undone_at IS NULL AND created_at > ?", params: [Number(open.id), Number(last?.ts ?? 0)] }) as any[];
    const removed = folds.reduce((n: number, f: any) => n + Number(f.tokens ?? 0) - Math.ceil((String(f.summary).length + String(f.constraints ?? "").length) / 4), 0);
    await ctx.fns.procs.db.run({ sql: "UPDATE agent_cleanups SET before_tokens = COALESCE(before_tokens, ?) WHERE id = ?", params: [before || null, Number(open.id)] });
    const r = await ctx.fns.agent.closeCleanup({ agentId: opts.agentId, afterTokens: Math.max(0, before - removed) });
    return { closed: r ? `cl-${r.id}` : null };
}
