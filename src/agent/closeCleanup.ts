/**
 * Closes the agent's open cleanup: records the size after it, moves the self-compaction baseline, shows one line in the chat
 *
 * Status becomes "applied" when the cleanup made folds (or `status` says so), "nothing" otherwise ("keep" answers). The
 * chat gets one quiet `cleanup` event — not part of the model context — that opens the cleanup card. The baseline in
 * `agent.scratchpad.selfCompaction` moves to the current size, so the next prompt comes after another +X.
 * @param opts.agentId Agent being tidied.
 * @param opts.afterTokens Context size after the cleanup, when known.
 * @param opts.status Override: "applied", "nothing" or "discarded".
 * @param opts.note What the model said, for "keep" answers.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent being tidied. */
        agentId: string;
        /** Context size after the cleanup, when known. */
        afterTokens?: number;
        /** Override: "applied", "nothing" or "discarded". */
        status?: string;
        /** What the model said, for "keep" answers. */
        note?: string;
    },
): Promise<{ id: number; status: string } | null> {
    const row = (await ctx.fns.procs.db.select({ sql: "SELECT id, reason, before_tokens FROM agent_cleanups WHERE agent_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1", params: [opts.agentId] }) as any[])[0];
    if (!row) return null;
    const id = Number(row.id);
    const folds = await ctx.fns.procs.db.select({ sql: "SELECT from_idx, to_idx, tokens FROM agent_folds WHERE cleanup_id = ? AND undone_at IS NULL ORDER BY from_idx", params: [id] }) as any[];
    const status = opts.status ?? (folds.length ? "applied" : "nothing");
    await ctx.fns.procs.db.run({ sql: "UPDATE agent_cleanups SET status = ?, after_tokens = ?, note = COALESCE(?, note), finished_at = ? WHERE id = ?", params: [status, opts.afterTokens ?? null, opts.note ?? null, Date.now(), id] });
    if (opts.afterTokens != null) {
        const at = Date.now();
        const lastIdx = Number(((await ctx.fns.procs.db.select({ sql: "SELECT COALESCE(MAX(idx), -1) AS i FROM messages WHERE agent_id = ?", params: [opts.agentId] })) as any[])[0]?.i ?? -1);
        await ctx.fns.session.mutateScratchpad({ id: opts.agentId, mutate: (s: Record<string, any>) => { s.selfCompaction = { ...(s.selfCompaction ?? {}), baselineTokens: opts.afterTokens, baselineAt: at, baselineIdx: lastIdx, lastCleanup: id }; } }).catch(() => undefined);
        const live = (ctx.state as any).agent?.[opts.agentId];
        if (live) { live.scratchpad ??= {}; live.scratchpad.selfCompaction = { ...(live.scratchpad.selfCompaction ?? {}), baselineTokens: opts.afterTokens, baselineAt: at, baselineIdx: lastIdx, lastCleanup: id }; }
    }
    const saved = folds.reduce((n: number, f: any) => n + Number(f.tokens ?? 0), 0);
    await ctx.fns.session.appendEvent({ id: opts.agentId, event: {
        type: "cleanup", agentId: opts.agentId, cleanupId: id, status, reason: row.reason,
        folds: folds.map((f: any) => [Number(f.from_idx), Number(f.to_idx)]),
        saved, before: row.before_tokens == null ? null : Number(row.before_tokens), after: opts.afterTokens ?? null,
    } }).catch(() => undefined);
    return { id, status };
}
