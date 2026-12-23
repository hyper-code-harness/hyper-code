/**
 * Brings back anything from the agent's own history by one short query
 *
 * `#44` — that step whole (up to `limit` characters); `#44:2000` — from character 2000; `#13-#40` — table of contents of
 * the range (idx · role/tool · size · first line); `cl-7` — what a cleanup did; anything else — full-text search
 * (paradedb bm25) over the agent's whole line, including rows folded or compacted away and a fork's inherited prefix,
 * plus fold summaries. Search returns short hit lines, never whole texts. Large tool results stored by reference are read
 * through agent.readResult.
 * @param opts.agentId Agent whose history is read.
 * @param opts.query `#idx`, `#idx:offset`, `#from-#to`, `cl-<id>`, or text to search.
 * @param opts.limit Characters returned for one step. @default 8000 @maximum 16000
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose history is read. */
        agentId: string;
        /** `#idx`, `#idx:offset`, `#from-#to`, `cl-<id>`, or text to search. */
        query: string;
        /** Characters returned for one step. @default 8000 @maximum 16000 */
        limit?: number;
    },
): Promise<string> {
    const id = opts.agentId;
    const q = String(opts.query ?? "").trim();
    const limit = Math.min(16000, Math.max(200, Number(opts.limit ?? 8000)));
    const k = (n: number) => n >= 1000 ? `${(n / 1000).toFixed(1)}K` : `${n}`;
    const one = (s: string, n = 100) => s.replace(/\s+/g, " ").trim().slice(0, n);
    // The agent's whole line: a fork reads its inherited prefix from the parent.
    const lineOwners = async (): Promise<Array<{ id: string; upTo: number | null }>> => {
        const out: Array<{ id: string; upTo: number | null }> = [{ id, upTo: null }];
        let cur = id;
        for (let i = 0; i < 8; i++) {
            const r = (await ctx.fns.procs.db.select({ sql: "SELECT parent_id, fork_offset FROM agents WHERE id = ?", params: [cur] }) as any[])[0];
            if (!r?.parent_id || r.fork_offset == null) break;
            out.push({ id: String(r.parent_id), upTo: Number(r.fork_offset) - 1 });
            cur = String(r.parent_id);
        }
        return out;
    };
    const textOf = (row: any): string => {
        let c = row.content;
        if (typeof c === "string" && c.startsWith("[") && c.includes('"type"')) { try { c = JSON.parse(c); } catch { /* text */ } }
        if (Array.isArray(c)) c = c.map((p: any) => p?.type === "text" ? p.text : p?.type === "image" || p?.type === "image_ref" ? "[image]" : `[${p?.type ?? "part"}]`).join("\n");
        const calls = typeof row.tool_calls === "string" ? JSON.parse(row.tool_calls) : row.tool_calls;
        const callText = Array.isArray(calls) && calls.length ? "\n" + calls.map((t: any) => `→ ${t.name}(${JSON.stringify(t.args ?? {}).slice(0, 2000)})`).join("\n") : "";
        return String(c ?? "") + callText;
    };
    const rowAt = async (idx: number) => {
        for (const o of await lineOwners()) {
            if (o.upTo != null && idx > o.upTo) continue;
            const r = (await ctx.fns.procs.db.select({ sql: "SELECT idx, role, message_type, content, tool_calls, tool_call_id, result_ref FROM messages WHERE agent_id = ? AND idx = ?", params: [o.id, idx] }) as any[])[0];
            if (r) return r;
        }
        return null;
    };

    const step = /^#(\d+)(?::(\d+))?$/.exec(q);
    if (step) {
        const idx = Number(step[1]), offset = Number(step[2] ?? 0);
        const r = await rowAt(idx);
        if (!r) return `#${idx}: not found`;
        const ref = typeof r.result_ref === "string" ? JSON.parse(r.result_ref) : r.result_ref;
        if (ref?.id) {
            const page: any = await ctx.fns.agent.readResult({ id: String(ref.id), offset, limit });
            const body = String(page?.text ?? page?.content ?? JSON.stringify(page));
            return `#${idx} ${r.role} · stored result ${k(Number(ref.bytes ?? 0) / 4)} · from ${offset}\n${body}`;
        }
        const text = textOf(r);
        const chunk = text.slice(offset, offset + limit);
        const more = offset + limit < text.length ? `\n… ${text.length - offset - limit} more characters: recall("#${idx}:${offset + limit}")` : "";
        return `#${idx} ${r.role}${r.message_type && r.message_type !== "message" ? `/${r.message_type}` : ""} · ${k(Math.ceil(text.length / 4))}\n${chunk}${more}`;
    }

    const range = /^#(\d+)\s*-\s*#?(\d+)$/.exec(q);
    if (range) {
        const from = Number(range[1]), to = Math.min(Number(range[2]), Number(range[1]) + 400);
        const lines: string[] = [];
        const names = new Map<string, string>();
        for (let i = from; i <= to; i++) {
            const r = await rowAt(i);
            if (!r) continue;
            const calls = typeof r.tool_calls === "string" ? JSON.parse(r.tool_calls) : r.tool_calls;
            for (const c of Array.isArray(calls) ? calls : []) names.set(String(c.id), String(c.name));
            const text = textOf(r);
            const who = r.role === "tool" ? `tool:${names.get(String(r.tool_call_id)) ?? "?"}` : r.role + (r.message_type && r.message_type !== "message" ? `/${r.message_type}` : "");
            lines.push(`#${i} · ${who} · ${k(Math.ceil(text.length / 4))} · ${one(text)}`);
        }
        return lines.length ? lines.join("\n") + (Number(range[2]) > to ? `\n… capped at 400 rows: recall("#${to + 1}-#${range[2]}")` : "") : `#${from}-#${range[2]}: nothing`;
    }

    const cl = /^cl-(\d+)$/i.exec(q);
    if (cl) {
        const c = (await ctx.fns.procs.db.select({ sql: "SELECT * FROM agent_cleanups WHERE id = ? AND agent_id = ?", params: [Number(cl[1]), id] }) as any[])[0];
        if (!c) return `${q}: not found`;
        const folds = await ctx.fns.procs.db.select({ sql: "SELECT from_idx, to_idx, tokens, summary, lesson, constraints, undone_at FROM agent_folds WHERE cleanup_id = ? ORDER BY from_idx", params: [Number(cl[1])] }) as any[];
        const notes = await ctx.fns.procs.db.select({ sql: "SELECT key, title FROM memory WHERE agent_id = ? AND updated_at BETWEEN ? AND ?", params: [id, Number(c.created_at), Number(c.finished_at ?? Date.now())] }).catch(() => []) as any[];
        return [
            `cl-${c.id} · ${c.reason} · ${c.status}${c.undone_at ? " · undone" : ""} · ${c.before_tokens ? k(Number(c.before_tokens)) : "?"} → ${c.after_tokens ? k(Number(c.after_tokens)) : "?"}`,
            ...folds.map((f: any) => `fold #${f.from_idx}-#${f.to_idx} · ${k(Number(f.tokens))}${f.undone_at ? " · undone" : ""}: ${one(String(f.summary), 300)}${f.lesson ? ` · lesson: ${one(String(f.lesson), 200)}` : ""}${f.constraints ? ` · constraints: ${one(String(f.constraints), 200)}` : ""}`),
            ...notes.map((n: any) => `memory ${n.key}${n.title ? ` — ${n.title}` : ""}`),
            c.note ? `note: ${c.note}` : "",
        ].filter(Boolean).join("\n");
    }

    // Search: bm25 over the agent's whole line, plus fold summaries.
    const owners = await lineOwners();
    const hits: Array<{ idx: number; role: string; score: number; text: string }> = [];
    for (const o of owners) {
        const rows = await ctx.fns.procs.db.select({
            sql: `SELECT idx, role, content, paradedb.score(id) AS s FROM messages WHERE agent_id = ? AND content @@@ ? ${o.upTo != null ? "AND idx <= ?" : ""} ORDER BY s DESC LIMIT 20`,
            params: o.upTo != null ? [o.id, q, o.upTo] : [o.id, q],
        }).catch(async () => ctx.fns.procs.db.select({
            sql: `SELECT idx, role, content, 0 AS s FROM messages WHERE agent_id = ? AND content ILIKE ? ${o.upTo != null ? "AND idx <= ?" : ""} ORDER BY idx DESC LIMIT 20`,
            params: o.upTo != null ? [o.id, `%${q}%`, o.upTo] : [o.id, `%${q}%`],
        })) as any[];
        for (const r of rows) hits.push({ idx: Number(r.idx), role: String(r.role), score: Number(r.s ?? 0), text: String(r.content ?? "") });
    }
    const word = q.split(/\s+/).find((w) => w.length > 2) ?? q;
    const snippet = (t: string) => { const at = t.toLowerCase().indexOf(word.toLowerCase()); return one(at < 0 ? t : t.slice(Math.max(0, at - 60), at + 100), 160); };
    const summaries = await ctx.fns.procs.db.select({ sql: "SELECT from_idx, to_idx, cleanup_id, summary FROM agent_folds WHERE agent_id = ? AND undone_at IS NULL AND (summary ILIKE ? OR lesson ILIKE ? OR constraints ILIKE ?) LIMIT 5", params: [id, `%${word}%`, `%${word}%`, `%${word}%`] }) as any[];
    const out = [
        ...summaries.map((f: any) => `fold #${f.from_idx}-#${f.to_idx} (cl-${f.cleanup_id}): ${one(String(f.summary), 200)}`),
        ...hits.sort((a, b) => b.score - a.score).slice(0, 15).map((h) => `#${h.idx} · ${h.role} · «${snippet(h.text)}»`),
    ];
    return out.length ? out.join("\n") + `\n(read one with recall("#idx"))` : `nothing found for "${q}"`;
}
