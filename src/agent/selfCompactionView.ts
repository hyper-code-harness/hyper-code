/**
 * Adds self-compaction numbers to one provider request: `[#idx · size]` on foldable rows and a trailing context line
 *
 * Works on the request copy only — nothing is persisted. Tool results get `[#idx · 12K]`, incoming messages (human, other
 * agents, team updates, job reports, wakes) get `[#idx]`; harness rows (status line, world state, compaction summaries)
 * and assistant turns get nothing, so the model never learns to write markers itself. The labels depend only on idx and
 * content, so the cached prefix stays byte-identical between requests. The context line reports growth of this run,
 * growth since the last cleanup, total, % of window left and the auto-compaction point; it is a separate trailing user
 * message, so the next request drops it without touching the cached prefix. The baseline lives in
 * `agent.scratchpad.selfCompaction`; it is created on first use and lowered whenever the context shrank (any compaction).
 * Returns the messages unchanged and line null when the mode is off.
 * @param opts.agent Agent the request is built for.
 * @param opts.messages Request messages (after projection and repair), each with its transcript `idx` where it has one.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent the request is built for. */
        agent: types.agent.Agent;
        /** Request messages (after projection and repair), each with its transcript `idx` where it has one. */
        messages: any[];
        /** Only label the rows, exactly as the chat's own request does: no context line, no suggestion, nothing stored. @default false */
        labelsOnly?: boolean;
    },
): Promise<{ messages: any[]; line: string | null; numbers: { total: number; run: number; sinceCleanup: number; window: number | null; autoAt: number | null; delta: number; asked?: string } | null }> {
    const agent = opts.agent;
    const cfg = await ctx.fns.agent.selfCompactionConfig({ agentId: agent.id, model: agent.model });
    if (!cfg.enabled) return { messages: opts.messages, line: null, numbers: null };

    const k = (n: number) => n >= 10_000 ? `${Math.round(n / 1000)}K` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : `${Math.max(0, Math.round(n))}`;
    const HARNESS = new Set(["status_line", "world_state", "compaction_summary", "anthropic_compaction", "codex_compaction", "goal_sidecar_input", "skill_invocation"]);
    const label = (m: any): string | null => {
        if (typeof m?.idx !== "number") return null;
        // A folded or summarized row already carries its own [#idx …] head.
        if (typeof m.content === "string" && m.content.startsWith(`[#${m.idx} `)) return null;
        if (m.role === "tool") return `[#${m.idx} · ${k(ctx.fns.compaction.estimateTokens({ messages: [m] }))}]`;
        if (m.role === "user" && !HARNESS.has(String(m.message_type ?? "message"))) return `[#${m.idx}]`;
        return null;
    };
    const prefix = (content: any, tag: string) => {
        if (typeof content === "string") return `${tag} ${content}`;
        if (Array.isArray(content)) {
            const i = content.findIndex((p: any) => p?.type === "text" && typeof p.text === "string");
            if (i < 0) return [{ type: "text", text: tag }, ...content];
            return content.map((p: any, j: number) => j === i ? { ...p, text: `${tag} ${p.text}` } : p);
        }
        return content;
    };
    const messages = opts.messages.map((m: any) => { const tag = label(m); return tag ? { ...m, content: prefix(m.content, tag) } : m; });

    if (opts.labelsOnly) return { messages, line: null, numbers: null };

    // Total: the provider's count of the last request plus what was appended since.
    const usageRows = await ctx.fns.procs.db.select({ sql: "SELECT idx, ts, usage FROM messages WHERE agent_id = ? AND usage IS NOT NULL ORDER BY idx DESC LIMIT 1", params: [agent.id] }) as any[];
    const tokensOf = (u: any) => { const v = typeof u === "string" ? JSON.parse(u) : u ?? {}; return Number(v.prompt_tokens ?? v.input_tokens ?? 0) + Number(v.completion_tokens ?? v.output_tokens ?? 0); };
    const lastUsage = usageRows[0] ? { idx: Number(usageRows[0].idx), tokens: tokensOf(usageRows[0].usage) } : null;
    const after = lastUsage ? opts.messages.filter((m: any) => typeof m?.idx === "number" && m.idx > lastUsage.idx) : opts.messages;
    // A fold or unfold made after that count is not in it yet: subtract what a fold saves, add back what an unfold
    // restores — otherwise the line lags one request behind every cleanup.
    let foldShift = 0;
    if (usageRows[0]) {
        const usageTs = Number(usageRows[0].ts ?? 0);
        const shifts = await Promise.resolve().then(() => ctx.fns.procs.db.select({ sql: `SELECT tokens, length(summary) + length(COALESCE(lesson, '')) + length(COALESCE(constraints, '')) AS chars, created_at, undone_at FROM agent_folds WHERE agent_id = ? AND (created_at > ? OR undone_at > ?)`, params: [agent.id, usageTs, usageTs] })).catch(() => []) as any[];
        for (const f of shifts) {
            const saved = Math.max(0, Number(f.tokens ?? 0) - Math.ceil(Number(f.chars ?? 0) / 4));
            const madeAfter = Number(f.created_at) > usageTs, undoneAfter = f.undone_at != null && Number(f.undone_at) > usageTs;
            if (madeAfter && f.undone_at == null) foldShift -= saved;
            else if (!madeAfter && undoneAfter) foldShift += saved;
        }
    }
    const total = Math.max(0, (lastUsage?.tokens ?? 0) + foldShift + ctx.fns.compaction.estimateTokens({ messages: after }));

    // This run starts at the latest human message; its starting size is the last provider count before it.
    const human = (await ctx.fns.procs.db.select({ sql: "SELECT MAX(idx) AS idx FROM messages WHERE agent_id = ? AND role = 'user' AND message_type = 'message' AND excluded_from_cursor = 0 AND (author IS NULL OR author NOT LIKE 'agent:%')", params: [agent.id] }) as any[])[0];
    const humanIdx = human?.idx == null ? -1 : Number(human.idx);
    const before = (await ctx.fns.procs.db.select({ sql: "SELECT usage FROM messages WHERE agent_id = ? AND usage IS NOT NULL AND idx < ? ORDER BY idx DESC LIMIT 1", params: [agent.id, humanIdx] }) as any[])[0];
    const runStart = before ? tokensOf(before.usage) : 0;
    const run = Math.max(0, total - runStart);

    // Baseline since the last cleanup: created on first use, lowered when the context shrank.
    const state = (agent.scratchpad as any)?.selfCompaction ?? {};
    let baseline = Number(state.baselineTokens);
    // The baseline is set only from the provider's own count: before the first reply our estimate misses the system
    // prompt and tool schemas (~30K), and growth measured from it is mostly that prompt.
    if (!lastUsage) baseline = total;
    else if (!Number.isFinite(baseline) || baseline > total) {
        baseline = total;
        const lastIdx = Math.max(-1, ...opts.messages.map((m: any) => typeof m?.idx === "number" ? m.idx : -1));
        const next = { ...state, baselineTokens: total, baselineAt: Date.now(), baselineIdx: lastIdx };
        agent.scratchpad ??= {};
        (agent.scratchpad as any).selfCompaction = next;
        await ctx.fns.session.mutateScratchpad({ id: agent.id, mutate: (s: Record<string, any>) => { s.selfCompaction = { ...(s.selfCompaction ?? {}), baselineTokens: total, baselineAt: next.baselineAt, baselineIdx: lastIdx }; } }).catch(() => undefined);
    }
    const sinceCleanup = Math.max(0, total - baseline);

    const window = cfg.window;
    const configured = await ctx.fns.settings.getNumber({ module: "agent", scopeType: "global", key: "autoCompactTokens", fallback: 700000 });
    const percent = await ctx.fns.settings.getNumber({ module: "agent", scopeType: "global", key: "autoCompactWindowPercent", fallback: 80 });
    const byWindow = window ? Math.floor(window * Math.min(95, Math.max(30, Number(percent ?? 80))) / 100) : Infinity;
    const autoAtRaw = Math.min(Number(configured ?? 700000), byWindow);
    const autoAt = Number.isFinite(autoAtRaw) ? autoAtRaw : null;

    // What this run cost: every request resends the whole context.
    const spentRows = await ctx.fns.procs.db.select({ sql: "SELECT usage FROM messages WHERE agent_id = ? AND usage IS NOT NULL AND idx > ?", params: [agent.id, humanIdx] }) as any[];
    const spent = spentRows.reduce((acc: any, r: any) => {
        const v = typeof r.usage === "string" ? JSON.parse(r.usage) : r.usage ?? {};
        acc.requests++; acc.input += Number(v.prompt_tokens ?? v.input_tokens ?? 0); acc.cached += Number(v.cache_read_tokens ?? v.cache_read_input_tokens ?? 0);
        return acc;
    }, { requests: 0, input: 0, cached: 0 });
    const M = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : k(n);
    const parts = [
        `this run +${k(run)}`,
        `${state.lastCleanup ? "since last cleanup" : "since the mode saw this context"} +${k(sinceCleanup)} (suggestion at +${k(cfg.deltaTokens)} growth)`,
        window ? `total ${k(total)} of ${k(window)} · ${Math.max(0, Math.round((1 - total / window) * 100))}% of window left` : `total ${k(total)}`,
        autoAt ? `auto-compaction at ${k(autoAt)} (${k(Math.max(0, autoAt - total))} to go)` : null,
        spent.requests ? `spent this run: ${spent.requests} request${spent.requests === 1 ? "" : "s"} · ${M(spent.input)} input${spent.input ? ` (${Math.round(spent.cached / spent.input * 100)}% cached)` : ""}` : null,
    ].filter(Boolean);
    let line = `[context] ${parts.join(" · ")}`;

    // Suggestions. Never mid-run, except at the critical size. End of run: the first request of a new run, when the
    // context grew by X since the last cleanup. Each opens a cleanup; the end of the run closes it, and "keep"
    // (no fold) moves the baseline, so the next suggestion comes after another +X.
    const firstOfRun = humanIdx >= 0 && !opts.messages.some((m: any) => typeof m?.idx === "number" && m.idx > humanIdx && m.role === "assistant");
    const critical = window ? total >= window * cfg.criticalPercent / 100 : false;
    const askedCritical = Number(state.criticalAskedAt ?? -1) === humanIdx;
    const largest = opts.messages
        .filter((m: any) => m?.role === "tool" && typeof m.idx === "number" && (typeof state.baselineIdx !== "number" || m.idx > state.baselineIdx))
        .map((m: any) => ({ idx: m.idx, size: ctx.fns.compaction.estimateTokens({ messages: [m] }) }))
        .sort((a: any, b: any) => b.size - a.size).slice(0, 3)
        .map((x: any) => `#${x.idx} ${k(x.size)}`).join(", ");
    let reason: string | null = null;
    if (critical && !askedCritical) {
        reason = "critical";
        line += `\n[context] ${window ? Math.max(0, Math.round((1 - total / window) * 100)) : "?"}% of the window left — ordinary auto-compaction comes next. Write what matters to memory, then fold what is finished now (ctx.fns.agent.fold, or ctx.fns.agent.compactSelf for everything so far)${largest ? `; largest since the last cleanup: ${largest}` : ""}. Then continue the task.`;
    } else if (lastUsage && firstOfRun && sinceCleanup >= cfg.deltaTokens) {
        reason = "end_of_run";
        line += `\n[context] The context grew +${k(sinceCleanup)} since the last cleanup${largest ? `; largest: ${largest}` : ""}. You decide: if a piece is finished and its raw output is no longer needed, first write what matters to memory, then fold it (ctx.fns.agent.fold) before you go on; if you still need it, keep it — that is a fine answer, and you will not be asked again until another +${k(cfg.deltaTokens)}. Then answer the message as usual.`;
    }
    if (reason) {
        await ctx.fns.agent.openCleanup({ agentId: agent.id, reason, beforeTokens: total }).catch(() => undefined);
        if (reason === "critical") {
            (agent.scratchpad as any).selfCompaction = { ...((agent.scratchpad as any).selfCompaction ?? {}), criticalAskedAt: humanIdx };
            await ctx.fns.session.mutateScratchpad({ id: agent.id, mutate: (s: Record<string, any>) => { s.selfCompaction = { ...(s.selfCompaction ?? {}), criticalAskedAt: humanIdx }; } }).catch(() => undefined);
        }
    }
    return { messages, line, numbers: { total, run, sinceCleanup, window, autoAt, delta: cfg.deltaTokens, ...(reason ? { asked: reason } : {}) } as any };
}
