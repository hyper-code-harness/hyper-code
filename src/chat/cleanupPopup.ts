/**
 * Opens the card of one self-compaction cleanup in the app popup: reason, sizes, each fold with its summary, memory notes, undo
 * @param opts.agentId Agent the cleanup belongs to.
 * @param opts.cleanupId Cleanup id (the number in cl-<id>).
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Agent the cleanup belongs to. */
    agentId: string;
    /** Cleanup id (the number in cl-<id>). */
    cleanupId: number;
}): Promise<Response> {
    const id = String(opts.agentId), cid = Number(opts.cleanupId);
    const c = (await ctx.fns.procs.db.select({ sql: "SELECT * FROM agent_cleanups WHERE id = ? AND agent_id = ?", params: [cid, id] }) as any[])[0];
    const folds = c ? await ctx.fns.procs.db.select({ sql: "SELECT from_idx, to_idx, tokens, summary, lesson, constraints, unverified, undone_at FROM agent_folds WHERE cleanup_id = ? ORDER BY from_idx", params: [cid] }) as any[] : [];
    const notes = c ? await ctx.fns.procs.db.select({ sql: "SELECT key, title FROM memory WHERE agent_id = ? AND updated_at BETWEEN ? AND ?", params: [id, Number(c.created_at), Number(c.finished_at ?? Date.now())] }).catch(() => []) as any[] : [];
    const html = ctx.fns.chat.cleanupPopupDraw({
        agentId: id,
        cleanupId: cid,
        found: !!c,
        reason: String(c?.reason ?? ""),
        status: c?.undone_at ? "undone" : String(c?.status ?? ""),
        beforeK: c?.before_tokens == null ? null : Math.round(Number(c.before_tokens) / 1000),
        afterK: c?.after_tokens == null ? null : Math.round(Number(c.after_tokens) / 1000),
        note: c?.note ?? null,
        folds: folds.map((f: any) => ({ range: `#${f.from_idx}–#${f.to_idx}`, recall: `#${f.from_idx}-#${f.to_idx}`, k: Math.round(Number(f.tokens) / 1000), summary: String(f.summary), lesson: f.lesson ?? null, constraints: f.constraints ?? null, unverified: f.unverified ?? null, undone: !!f.undone_at })),
        notes: notes.map((n: any) => ({ key: String(n.key), title: String(n.title ?? "") })),
        canUndo: !!c && !c.undone_at && folds.some((f: any) => !f.undone_at),
    });
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}
