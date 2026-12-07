/**
 * Schedules the self-compaction sleep turn after a run: a `sleep` job that fires after selfCompactionPauseSec of silence
 *
 * Called by agent.afterRunSelfCompaction. Only when the mode is on and the context grew by at least X since the last
 * cleanup. One pending sleep per agent: an existing one is moved to the new time. A new human message cancels it
 * (agent.cancelSleep from submitMessage); when it fires, jobs.poll runs agent.sleepTurn.
 * @param opts.agentId Agent whose run finished.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose run finished. */
        agentId: string;
    },
): Promise<{ scheduled: boolean; at?: number; reason?: string }> {
    const cfg = await ctx.fns.agent.selfCompactionConfig({ agentId: opts.agentId });
    if (!cfg.enabled) return { scheduled: false, reason: "off" };
    const row = (await ctx.fns.procs.db.select({ sql: "SELECT scratchpad, created_by, parent_id FROM agents WHERE id = ? AND archived_at IS NULL", params: [opts.agentId] }) as any[])[0];
    if (!row) return { scheduled: false, reason: "no agent" };
    const pad = typeof row.scratchpad === "string" ? JSON.parse(row.scratchpad || "{}") : row.scratchpad ?? {};
    if (pad.sleepFor) return { scheduled: false, reason: "is a sleep turn" };
    const last = (await ctx.fns.procs.db.select({ sql: "SELECT usage FROM messages WHERE agent_id = ? AND usage IS NOT NULL ORDER BY idx DESC LIMIT 1", params: [opts.agentId] }) as any[])[0];
    const u = last ? (typeof last.usage === "string" ? JSON.parse(last.usage) : last.usage) : {};
    const total = Number(u.prompt_tokens ?? u.input_tokens ?? 0) + Number(u.completion_tokens ?? u.output_tokens ?? 0);
    const baseline = Number(pad.selfCompaction?.baselineTokens ?? total);
    if (total - baseline < cfg.deltaTokens) return { scheduled: false, reason: "below threshold" };
    const at = Date.now() + cfg.pauseSec * 1000;
    const pending = (await ctx.fns.procs.db.select({ sql: "SELECT id FROM jobs WHERE agent_id = ? AND runner = 'sleep' AND status = 'running' LIMIT 1", params: [opts.agentId] }) as any[])[0];
    if (pending) {
        await ctx.fns.procs.db.run({ sql: "UPDATE jobs SET next_at = ?, updated_at = ? WHERE id = ?", params: [at, Date.now(), pending.id] });
        return { scheduled: true, at };
    }
    const id = `sl_${Bun.randomUUIDv7()}`;
    const now = Date.now();
    await ctx.fns.procs.db.run({
        sql: `INSERT INTO jobs (id, kind, runner, spec, state, status, owner_id, created_by, agent_id, prompt, execution_id, next_at, created_at, started_at, updated_at)
              VALUES (?, 'schedule', 'sleep', ?::jsonb, '{}'::jsonb, 'running', ?, 'system', ?, '', ?, ?, ?, ?, ?)`,
        params: [id, JSON.stringify({ title: "self-compaction sleep turn" }), row.created_by ?? null, opts.agentId, id, at, now, now, now],
    });
    return { scheduled: true, at };
}
