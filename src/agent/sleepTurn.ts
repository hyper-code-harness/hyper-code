/**
 * Runs the self-compaction sleep turn: a hidden fork of the agent tidies its context while the person is silent
 *
 * Called by jobs.poll when a `sleep` job (agent.scheduleSleep) fires. Skips when the mode is off, the agent is busy, or
 * a person wrote after the last run. Opens a `sleep` cleanup on the agent, forks it hidden (scratchpad.sleepFor = the
 * agent, so fold/recall act on the agent), and runs one turn with the growth report. The fork may fold,
 * write memory, or do nothing; it writes nothing to the agent's chat. If the person writes while it runs, the cleanup is
 * undone (folds discarded, memory stays). Otherwise the cleanup is closed with the new size. The fork is deleted.
 * @param opts.agentId Agent to tidy.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent to tidy. */
        agentId: string;
    },
): Promise<{ status: "applied" | "nothing" | "discarded" | "skipped"; reason?: string; cleanup?: string }> {
    const id = opts.agentId;
    const cfg = await ctx.fns.agent.selfCompactionConfig({ agentId: id });
    if (!cfg.enabled) return { status: "skipped", reason: "off" };
    const row = (await ctx.fns.procs.db.select({ sql: "SELECT run_state, next_run_at, archived_at FROM agents WHERE id = ?", params: [id] }) as any[])[0];
    if (!row || row.archived_at != null) return { status: "skipped", reason: "no agent" };
    if (row.run_state === "running" || row.next_run_at != null) return { status: "skipped", reason: "busy" };
    const lastIdx = async () => Number(((await ctx.fns.procs.db.select({ sql: "SELECT COALESCE(MAX(idx), -1) AS i FROM messages WHERE agent_id = ? AND role = 'user' AND message_type = 'message' AND excluded_from_cursor = 0", params: [id] })) as any[])[0]?.i ?? -1);
    const humanBefore = await lastIdx();
    const lastAssistant = Number(((await ctx.fns.procs.db.select({ sql: "SELECT COALESCE(MAX(idx), -1) AS i FROM messages WHERE agent_id = ? AND role = 'assistant'", params: [id] })) as any[])[0]?.i ?? -1);
    if (humanBefore > lastAssistant) return { status: "skipped", reason: "the person wrote" };

    // Fresh from the database: the baseline lives in the scratchpad and may have moved since the live copy was loaded.
    const parent = await ctx.fns.session.load({ id });
    if (!parent) return { status: "skipped", reason: "no agent" };
    const view = await ctx.fns.agent.selfCompactionView({ agent: parent, messages: await ctx.fns.session.getFullMessages({ id }) });
    if (!view.numbers || view.numbers.sinceCleanup < cfg.deltaTokens) return { status: "skipped", reason: "below threshold" };
    const cleanupId = await ctx.fns.agent.openCleanup({ agentId: id, reason: "sleep", beforeTokens: view.numbers.total });
    await ctx.fns.procs.db.run({ sql: "UPDATE agent_cleanups SET reason = 'sleep' WHERE id = ?", params: [cleanupId] });

    const fork = await ctx.fns.session.fork({ id, title: `${parent.title || id} · sleep`, visibility: "hidden" });
    // The fork carries the agent's durable scratchpad as it is in the database now (session.fork may copy a live copy).
    const { plan: _plan, selfCompaction: _sc, ...durable } = (parent.scratchpad ?? {}) as Record<string, any>;
    fork.scratchpad = { ...durable, sleepFor: id };
    await ctx.fns.session.updateScratchpad({ id: fork.id, scratchpad: fork.scratchpad });
    const k = (n: number) => `${Math.round(n / 1000)}K`;
    const prompt = [
        `[sleep turn] The person has been silent for ${cfg.pauseSec} s. This is a private turn to tidy your context; nothing you write here reaches the chat.`,
        `Since your last cleanup the context grew +${k(view.numbers.sinceCleanup)} (total ${k(view.numbers.total)}${view.numbers.window ? ` of ${k(view.numbers.window)}` : ""}).`,
        `First write to memory (memory.write) what should outlive these pieces: decisions and why, pitfalls, how things work, agreements with the person.`,
        `Then fold finished pieces whose raw output you no longer need — or keep everything, that is a fine answer. This turn runs in a copy: pass the real agent's id, agentId: "${id}" (not agent.id), to ctx.fns.agent.fold / recall / unfold / folds / historySql.`,
        `Do not start new work, do not message anyone, do not change files. When done, reply with one line: what you folded or kept, and why.`,
    ].join("\n");
    let status: "applied" | "nothing" | "discarded" = "nothing";
    let note = "";
    try {
        const out: any = await ctx.fns.agent.run({ agent: fork, userText: prompt });
        note = String(out?.text ?? "").trim().slice(0, 500);
    } catch (error: any) {
        note = `sleep turn failed: ${String(error?.message ?? error).slice(0, 200)}`;
    }
    const humanAfter = await lastIdx();
    if (humanAfter > humanBefore) {
        await ctx.fns.agent.undoCleanup({ agentId: id, cleanupId }).catch(() => undefined);
        await ctx.fns.procs.db.run({ sql: "UPDATE agent_cleanups SET status = 'discarded', note = ?, finished_at = ? WHERE id = ?", params: ["the person wrote during the sleep turn", Date.now(), cleanupId] });
        status = "discarded";
    } else {
        const folds = await ctx.fns.procs.db.select({ sql: "SELECT tokens, summary, constraints FROM agent_folds WHERE cleanup_id = ? AND undone_at IS NULL", params: [cleanupId] }) as any[];
        const removed = folds.reduce((n: number, f: any) => n + Number(f.tokens ?? 0) - Math.ceil((String(f.summary).length + String(f.constraints ?? "").length) / 4), 0);
        const closed = await ctx.fns.agent.closeCleanup({ agentId: id, afterTokens: Math.max(0, view.numbers.total - removed), note: folds.length ? undefined : note || "kept everything" });
        status = (closed?.status as any) ?? (folds.length ? "applied" : "nothing");
    }
    await ctx.fns.session.delete({ id: fork.id }).catch(async () => { await ctx.fns.session.archive({ id: fork.id }).catch(() => undefined); });
    if ((ctx.state as any).agent) delete (ctx.state as any).agent[fork.id];
    return { status, cleanup: `cl-${cleanupId}` };
}
