/**
 * Replaces folded transcript ranges with their summaries in a projected message list
 *
 * Reads the agent's active folds (agent_folds, not undone) and rewrites the projection copy: every row whose idx lies in a
 * fold disappears, and in place of the first one a single user row carries the summary
 * (`[#13–#40 folded · cl-7] summary … · constraints: …`). Human messages inside a fold are listed in one line of the
 * summary (`humans inside: #12, #19 — recall("#idx")`), so the person's turns stay findable without a row each. Rows listed in a fold's `keep` stay verbatim after the summary. Rows without idx (checkpoint, bootstrap) are never touched; a fold
 * that would split a tool call from its result is applied only when both ends are inside. Nothing is persisted.
 * @param opts.agentId Agent whose folds are applied.
 * @param opts.messages Projected messages, each with its transcript idx where it has one.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose folds are applied. */
        agentId: string;
        /** Projected messages, each with its transcript idx where it has one. */
        messages: any[];
    },
): Promise<{ messages: any[]; applied: number }> {
    const folds = await ctx.fns.procs.db.select({
        sql: "SELECT id, cleanup_id, from_idx, to_idx, summary, lesson, constraints, unverified, tokens, keep, kind FROM agent_folds WHERE agent_id = ? AND undone_at IS NULL ORDER BY from_idx",
        params: [opts.agentId],
    }).catch(() => []) as any[];
    if (!folds.length) return { messages: opts.messages, applied: 0 };
    const k = (n: number) => n >= 1000 ? `${Math.round(n / 1000)}K` : `${n}`;
    const isHuman = (m: any) => m?.role === "user" && (m.message_type ?? "message") === "message" && !m.excluded_from_cursor && !String(m.author ?? "").startsWith("agent:");
    const out: any[] = [];
    let applied = 0;
    let i = 0;
    const msgs = opts.messages;
    while (i < msgs.length) {
        const m = msgs[i];
        const fold = typeof m?.idx === "number" ? folds.find((f: any) => m.idx >= Number(f.from_idx) && m.idx <= Number(f.to_idx)) : null;
        if (!fold) { out.push(m); i++; continue; }
        const from = Number(fold.from_idx), to = Number(fold.to_idx);
        // A single tool result: keep the row (its call stays answered), replace only the text.
        if (fold.kind === "result") {
            const head = `[#${from} · ${k(Number(fold.tokens ?? 0))} → summarized · cl-${fold.cleanup_id}] ${String(fold.summary).trim()}`;
            const extra = [fold.lesson ? `lesson: ${String(fold.lesson).trim()}` : "", fold.constraints ? `constraints: ${String(fold.constraints).trim()}` : "", `(original: recall("#${from}"))`].filter(Boolean).join("\n");
            out.push({ ...m, content: `${head}\n${extra}` });
            applied++; i++; continue;
        }
        let j = i;
        const humans: any[] = [];
        const keepSet = new Set<number>((typeof fold.keep === "string" ? JSON.parse(fold.keep) : fold.keep ?? []).map(Number));
        const kept: any[] = [];
        while (j < msgs.length && (typeof msgs[j]?.idx !== "number" || (msgs[j].idx >= from && msgs[j].idx <= to))) {
            if (typeof msgs[j]?.idx === "number" && keepSet.has(msgs[j].idx)) kept.push(msgs[j]);
            else if (typeof msgs[j]?.idx === "number" && isHuman(msgs[j])) humans.push(msgs[j]);
            j++;
        }
        // Never leave a tool call without its result: the piece must not end on an assistant row with calls.
        const lastIn = msgs[j - 1];
        if (lastIn?.role === "assistant" && lastIn?.tool_calls?.length) { out.push(m); i++; continue; }
        const label = fold.kind === "stage" ? "stage hand-off" : "folded";
        const parts = [`[#${from}–#${to} ${label} · cl-${fold.cleanup_id} · ${k(Number(fold.tokens ?? 0))}] ${String(fold.summary).trim()}`];
        if (fold.lesson) parts.push(`lesson: ${String(fold.lesson).trim()}`);
        if (fold.constraints) parts.push(`constraints: ${String(fold.constraints).trim()}`);
        if (fold.unverified) parts.push(`unverified: ${String(fold.unverified).trim()}`);
        if (humans.length) parts.push(`humans inside: ${humans.map((h: any) => `#${h.idx}`).join(", ")} — recall("#idx") reads one`);
        parts.push(`(originals: recall("#${from}-#${to}"))`);
        out.push({ role: "user", content: parts.join("\n"), message_type: "fold", excluded_from_cursor: true });
        // Rows the model asked to keep verbatim follow the summary, in their order (whole tool pairs, see agent.compactSelf).
        out.push(...kept);
        applied++;
        i = j;
    }
    return { messages: out, applied };
}
