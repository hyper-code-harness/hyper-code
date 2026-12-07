/**
 * Folds a finished piece of the agent's own context (#from–#to) into a summary written by the model
 *
 * The rows stay in the transcript; agent.applyFolds replaces them with the summary in every later request, and
 * `recall("#from-#to")` brings the originals back. Refused, with the reason and no change, when: the summary is empty;
 * the range overlaps an active fold; it would cut a tool call from its result; it contains the newest human message the
 * agent has not answered; it saves less than 1K tokens. `to` defaults to the last closed step. Recorded under the open
 * cleanup (agent.openCleanup), which the end of the run closes.
 * @param opts.agentId Agent whose context is folded.
 * @param opts.from First idx of the piece, or "turn" (since the latest human message) / "task" (since the active plan task started).
 * @param opts.to Last idx of the piece; default the last closed step.
 * @param opts.summary What to keep from the piece: results, decisions, what changed in the world (files, commits, DB writes, messages sent).
 * @param opts.lesson What you learned that should outlive the piece (a pitfall, a rule, a fact); optional, shown with the fold.
 * @param opts.constraints The person's requests and limits from inside the piece that must keep applying.
 * @param opts.unverified Anything the summary claims but was not checked.
 * @param opts.keep Rows inside the piece kept verbatim (agent.compactSelf); the caller makes them whole tool pairs.
 * @param opts.kind "fold" (default) or "stage" for a compactSelf hand-off.
 * @param opts.reason Cleanup reason when a new cleanup is opened. @default self
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose context is folded. */
        agentId: string;
        /** First idx of the piece, or "turn" (since the latest human message) / "task" (since the active plan task started). */
        from: number | string;
        /** Last idx of the piece; default the last closed step. */
        to?: number;
        /** What to keep from the piece: results, decisions, what changed in the world (files, commits, DB writes, messages sent). */
        summary: string;
        /** The person's requests and limits from inside the piece that must keep applying. */
        constraints?: string;
        /** What you learned that should outlive the piece (a pitfall, a rule, a fact); optional, shown with the fold. */
        lesson?: string;
        /** Anything the summary claims but was not checked. */
        unverified?: string;
        /** Rows inside the piece kept verbatim (agent.compactSelf); the caller makes them whole tool pairs. */
        keep?: number[];
        /** "fold" (default) or "stage" for a compactSelf hand-off; a single tool result is stored as "result". */
        kind?: "fold" | "stage";
        /** Cleanup reason when a new cleanup is opened. @default self */
        reason?: string;
    },
): Promise<{ ok: true; cleanup: string; from: number; to: number; tokens: number } | { ok: false; reason: string }> {
    const id = opts.agentId;
    const summary = String(opts.summary ?? "").trim();
    if (!summary) return { ok: false, reason: "summary is empty: write what to keep from the piece" };
    // The agent's whole line (a fork — e.g. the sleep turn — sees its parent's rows with the same idx).
    const rows = (await ctx.fns.session.getFullMessages({ id, includeExcluded: true }) as any[])
        .map((m: any) => ({ ...m, content: typeof m.content === "string" || m.content == null ? m.content : JSON.stringify(m.content), excluded_from_cursor: m.excluded_from_cursor ? 1 : 0 }));
    if (!rows.length) return { ok: false, reason: "empty transcript" };
    const isHuman = (m: any) => m.role === "user" && (m.message_type ?? "message") === "message" && Number(m.excluded_from_cursor ?? 0) === 0 && !String(m.author ?? "").startsWith("agent:");
    const lastHuman = [...rows].reverse().find(isHuman);
    // Last closed step: the latest row that is not an assistant turn waiting for results.
    const callsOf = (m: any) => { const t = typeof m.tool_calls === "string" ? JSON.parse(m.tool_calls) : m.tool_calls; return Array.isArray(t) ? t : []; };
    const answered = new Set(rows.filter((m: any) => m.role === "tool").map((m: any) => String(m.tool_call_id)));
    let lastClosed = rows[rows.length - 1].idx;
    for (let i = rows.length - 1; i >= 0; i--) {
        const m = rows[i];
        if (m.role === "assistant" && callsOf(m).some((c: any) => !answered.has(String(c.id)))) { lastClosed = (rows[i - 1]?.idx ?? -1); continue; }
        if (m.idx <= lastClosed) break;
    }
    let from: number;
    if (opts.from === "turn") from = lastHuman ? Number(lastHuman.idx) + 1 : 0;
    else if (opts.from === "task") {
        const started = Number((ctx.state as any).agent?.[id]?.scratchpad?.plan?.activeStartedIdx ?? NaN);
        if (!Number.isFinite(started)) return { ok: false, reason: 'no active plan task start known: pass a number for "from"' };
        from = started;
    } else from = Number(opts.from);
    const to = opts.to == null ? Number(lastClosed) : Number(opts.to);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) return { ok: false, reason: `bad range #${opts.from}–#${opts.to ?? "last"}` };
    if (to > Number(lastClosed)) return { ok: false, reason: `#${to} is not closed yet: the latest closed step is #${lastClosed}` };
    const piece = rows.filter((m: any) => m.idx >= from && m.idx <= to);
    if (!piece.length) return { ok: false, reason: `nothing in #${from}–#${to}` };
    const overlap = (await ctx.fns.procs.db.select({ sql: "SELECT from_idx, to_idx, cleanup_id FROM agent_folds WHERE agent_id = ? AND undone_at IS NULL AND from_idx <= ? AND to_idx >= ? LIMIT 1", params: [id, to, from] }) as any[])[0];
    if (overlap) return { ok: false, reason: `overlaps fold #${overlap.from_idx}–#${overlap.to_idx} (cl-${overlap.cleanup_id})` };
    // One tool result alone (from = to): only its text is replaced, its call stays — the pair is not split.
    const single = from === to && piece.length === 1 && piece[0].role === "tool";
    // Tool pairs: every call inside has its result inside, every result inside has its call inside.
    const callIds = new Set(piece.flatMap((m: any) => callsOf(m).map((c: any) => String(c.id))));
    const resultIds = new Set(piece.filter((m: any) => m.role === "tool").map((m: any) => String(m.tool_call_id)));
    // A refusal names the row on the other side and the range that would work, so the caller does not hunt for it.
    if (!single) for (const c of callIds) if (!resultIds.has(c)) {
        const res = rows.find((m: any) => m.role === "tool" && String(m.tool_call_id) === c && m.idx > to);
        return { ok: false, reason: res
            ? `a tool call inside has its result at #${res.idx}, after #${to}: try from #${from} to #${res.idx}`
            : `a tool call inside has no result yet: end the piece before it` };
    }
    if (!single) for (const r of resultIds) if (!callIds.has(r)) {
        const call = rows.find((m: any) => m.idx < from && callsOf(m).some((x: any) => String(x.id) === r));
        return { ok: false, reason: call
            ? `a tool result inside answers the call at #${call.idx}, before #${from}: try from #${call.idx} to #${to}`
            : `a tool result inside answers a call before #${from}: start earlier` };
    }
    if (lastHuman && Number(lastHuman.idx) >= from && Number(lastHuman.idx) <= to) {
        const answeredAfter = rows.some((m: any) => m.idx > Number(lastHuman.idx) && m.role === "assistant" && String(m.content ?? "").trim());
        if (!answeredAfter) return { ok: false, reason: `#${lastHuman.idx} is the person's newest message and is not answered yet` };
    }
    const keep = [...new Set((opts.keep ?? []).map(Number).filter((n) => n >= from && n <= to))];
    const folded = piece.filter((m: any) => !keep.includes(Number(m.idx)));
    const tokens = ctx.fns.compaction.estimateTokens({ messages: folded.map((m: any) => ({ content: m.content, tool_calls: callsOf(m) })) });
    const summaryTokens = Math.ceil((summary.length + String(opts.constraints ?? "").length + String(opts.lesson ?? "").length) / 4);
    if (tokens - summaryTokens < 1000) return { ok: false, reason: `saves only ${Math.max(0, tokens - summaryTokens)} tokens: not worth breaking the prompt cache` };
    const cleanupId = await ctx.fns.agent.openCleanup({ agentId: id, reason: opts.reason ?? "self" });
    const humans = piece.filter(isHuman).map((m: any) => Number(m.idx));
    await ctx.fns.procs.db.run({
        sql: "INSERT INTO agent_folds (agent_id, cleanup_id, from_idx, to_idx, summary, lesson, constraints, unverified, tokens, humans, keep, kind, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?::jsonb, ?, ?)",
        params: [id, cleanupId, from, to, summary, String(opts.lesson ?? "").trim() || null, String(opts.constraints ?? "").trim() || null, String(opts.unverified ?? "").trim() || null, tokens, JSON.stringify(humans), keep.length ? JSON.stringify(keep) : null, single ? "result" : (opts.kind ?? "fold"), Date.now()],
    });
    return { ok: true, cleanup: `cl-${cleanupId}`, from, to, tokens };
}
