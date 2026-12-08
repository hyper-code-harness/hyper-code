/**
 * Shows one memory record (memory v2) as a page: summary, full text, who created and changed it, rating, reads,
 * comments and votes
 *
 * The record page of the canvas memory viewer (memory.viewer links here). Only reads: opening it does not count as
 * a read in memory_reads. Address by id, or by key (+ project id or slug when several projects have the key).
 * @view
 * @live memory
 * @param opts.id Record id.
 * @param opts.key Record key, when no id.
 * @param opts.project Project id or slug for a key lookup; system first when omitted and the key is ambiguous.
 */
export default async function (ctx: Context, session: Session | null, opts: {
    /** Record id. */
    id?: number;
    /** Record key, when no id. */
    key?: string;
    /** Project id or slug for a key lookup; system first when omitted and the key is ambiguous. */
    project?: string;
}): Promise<string> {
    const w = ctx.fns.w;
    const esc = (text: string) => w.escape({ text });
    const db = ctx.fns.procs.db;
    let rows: any[];
    if (opts.id != null) rows = await db.select({ sql: "select m.*, p.slug from memories m left join projects p on p.id = m.project_id where m.id = ?", params: [Number(opts.id)] });
    else if (opts.key) rows = await db.select({
        sql: `select m.*, p.slug from memories m left join projects p on p.id = m.project_id
              where m.key = ? and (? = '' or p.id = ? or p.slug = ? or m.level = 'system')
              order by case when m.level = 'system' then 1 else 0 end limit 1`,
        params: [opts.key, opts.project ?? "", opts.project ?? "", opts.project ?? ""],
    });
    else rows = [];
    const r = rows[0];
    const back = `<a class="w-link" href="${esc(ctx.fns.rpc.url({ fn: "memory.viewer", params: {} }))}">← all memory</a>`;
    if (!r) return w.box({ body: back + w.empty({ title: "No such record", icon: "tray" }), mix: { layout: "stack", gap: "s4" } });
    // An agent may only see its own project's records and system ones.
    const agentId: string | undefined = (session as any)?.agentId;
    if (agentId && r.level === "project") {
        const a: any[] = await db.select({ sql: "select project_id from agents where id = ?", params: [agentId] });
        if (a[0]?.project_id !== r.project_id) return w.box({ body: back + w.empty({ title: "Another project's record", icon: "lock" }), mix: { layout: "stack", gap: "s4" } });
    }
    const [comments = [], votes = [], readers = []] = await Promise.all([
        db.select({ sql: "select author, body, at from memory_comments where memory_id = ? order by at", params: [r.id] }),
        db.select({ sql: "select agent_id, vote, note, at from memory_votes where memory_id = ? order by at", params: [r.id] }),
        db.select({ sql: "select agent_id, count(*)::int n, count(*) filter (where full_text)::int f, max(at) last from memory_reads where memory_id = ? group by 1 order by n desc limit 20", params: [r.id] }),
    ]) as any[][];
    const when = (ms: unknown) => ms == null ? "—" : new Date(Number(ms)).toISOString().slice(0, 16).replace("T", " ");
    const badges = [w.badge({ text: r.kind, tone: "info" }), w.badge({ text: r.level === "project" ? `project ${r.slug ?? r.project_id}` : "system" }),
        r.status === "obsolete" ? w.badge({ text: "obsolete", tone: "warning" }) : ""].join(" ");
    const head = w.heading({ title: r.key, meta: back + " · " + badges });
    const meta = w.keyValue({ cols: 2, items: [
        { key: "title", value: r.title ?? "" },
        { key: "version", value: Number(r.version) },
        { key: "created", value: `${when(r.created_at)} · ${r.created_by ?? "?"}` },
        { key: "changed", value: `${when(r.updated_at)} · ${r.updated_by ?? "?"}` },
        { key: "rating", value: Number(r.rating ?? 0) },
        { key: "reads", value: `${Number(r.read_count ?? 0)} (full ${Number(r.full_read_count ?? 0)}) · last ${when(r.last_read_at)} ${r.last_read_by ?? ""}` },
        ...(r.status === "obsolete" ? [{ key: "obsolete because", value: r.obsolete_reason ?? "—" }] : []),
    ] });
    const summary = w.card({ title: "Summary", icon: "text-align-left", body: await w.markdown({ source: String(r.summary ?? ""), size: "compact" }) });
    const full = w.card({ title: "Memory", icon: "brain", body: await w.markdown({ source: String(r.memory ?? ""), size: "compact" }) });
    const commentsCard = w.card({ title: `Comments (${comments.length})`, icon: "chat-circle", body: comments.length
        ? comments.map(c => `<div style="margin-bottom:8px"><div style="opacity:.6;font-size:12px">${esc(c.author ?? "?")} · ${when(c.at)}</div>${esc(c.body)}</div>`).join("")
        : `<div style="opacity:.6">none</div>` });
    const votesCard = w.card({ title: `Votes (${votes.length})`, icon: "star", body: votes.length
        ? votes.map(v => `<div>${Number(v.vote) > 0 ? "+1" : "−1"} · ${esc(v.agent_id ?? "?")} · ${when(v.at)}${v.note ? " — " + esc(v.note) : ""}</div>`).join("")
        : `<div style="opacity:.6">none</div>` });
    const readersCard = w.card({ title: "Readers", icon: "eye", body: readers.length
        ? readers.map(x => `<div>${esc(x.agent_id ?? "?")} · ${Number(x.n)} (full ${Number(x.f)}) · last ${when(x.last)}</div>`).join("")
        : `<div style="opacity:.6">nobody yet</div>` });
    return w.box({ body: head + meta + summary + full + commentsCard + votesCard + readersCard, mix: { layout: "stack", gap: "s4" } });
}
