/**
 * Hands the agent's whole context over as a stage summary written by the model itself (self-compaction compactSelf)
 *
 * One large fold, kind "stage": from the first row after the last active fold (or the start) up to the last closed step
 * before the person's newest message, replaced by `state` (where things stand) and `next` (what comes next). Rows listed
 * in `keep` stay verbatim; a kept tool result brings its call and a kept call brings its results, so pairs stay whole.
 * Everything stays recallable. Refused with the reason, nothing changed, like agent.fold.
 * @param opts.agentId Agent whose context is handed over.
 * @param opts.state Where things stand: results, decisions, what changed in the world.
 * @param opts.next What comes next.
 * @param opts.keep Indices to keep verbatim.
 * @param opts.constraints The person's requests and limits that must keep applying.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose context is handed over. */
        agentId: string;
        /** Where things stand: results, decisions, what changed in the world. */
        state: string;
        /** What comes next. */
        next?: string;
        /** Indices to keep verbatim. */
        keep?: number[];
        /** The person's requests and limits that must keep applying. */
        constraints?: string;
    },
): Promise<{ ok: true; cleanup: string; from: number; to: number; tokens: number } | { ok: false; reason: string }> {
    const id = opts.agentId;
    const state = String(opts.state ?? "").trim();
    if (!state) return { ok: false, reason: "state is empty: write where things stand" };
    const rows = await ctx.fns.session.getFullMessages({ id, includeExcluded: true }) as any[];
    if (!rows.length) return { ok: false, reason: "empty transcript" };
    const lastFold = Number(((await ctx.fns.procs.db.select({ sql: "SELECT COALESCE(MAX(to_idx), -1) AS t FROM agent_folds WHERE agent_id = ? AND undone_at IS NULL", params: [id] })) as any[])[0]?.t ?? -1);
    const isHuman = (m: any) => m.role === "user" && (m.message_type ?? "message") === "message" && !m.excluded_from_cursor && !String(m.author ?? "").startsWith("agent:");
    const newestHuman = [...rows].reverse().find(isHuman);
    // Up to just before the newest human message (it stays as it is), and only closed steps.
    const answered = new Set(rows.filter((m: any) => m.role === "tool").map((m: any) => String(m.tool_call_id)));
    let to = newestHuman ? Number(newestHuman.idx) - 1 : Number(rows[rows.length - 1].idx);
    for (let i = rows.length - 1; i >= 0; i--) {
        const m = rows[i];
        if (Number(m.idx) > to) continue;
        if (m.role === "assistant" && (m.tool_calls ?? []).some((c: any) => !answered.has(String(c.id)))) { to = Number(m.idx) - 1; continue; }
        if (m.role === "tool") { const call = rows.find((r: any) => (r.tool_calls ?? []).some((c: any) => String(c.id) === String(m.tool_call_id))); if (call && (call.tool_calls ?? []).some((c: any) => !answered.has(String(c.id)))) { to = Number(call.idx) - 1; continue; } }
        break;
    }
    const from = lastFold + 1;
    if (to < from) return { ok: false, reason: "nothing to hand over since the last fold" };
    // keep: whole tool pairs.
    const keep = new Set<number>((opts.keep ?? []).map(Number).filter((n) => n >= from && n <= to));
    for (const n of [...keep]) {
        const m = rows.find((r: any) => Number(r.idx) === n);
        if (!m) continue;
        if (m.role === "tool") { const call = rows.find((r: any) => (r.tool_calls ?? []).some((c: any) => String(c.id) === String(m.tool_call_id))); if (call) keep.add(Number(call.idx)); }
    }
    for (const n of [...keep]) {
        const m = rows.find((r: any) => Number(r.idx) === n);
        for (const c of m?.tool_calls ?? []) for (const r of rows) if (r.role === "tool" && String(r.tool_call_id) === String(c.id)) keep.add(Number(r.idx));
    }
    const summary = `Stage hand-off.\nWhere things stand: ${state}${opts.next?.trim() ? `\nNext: ${opts.next.trim()}` : ""}`;
    return await ctx.fns.agent.fold({ agentId: id, from, to, summary, constraints: opts.constraints, keep: [...keep].sort((a, b) => a - b), kind: "stage" });
}
