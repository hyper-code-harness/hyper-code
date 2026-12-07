/**
 * Brings a folded piece back in full: the model's own undo for a fold or a whole cleanup
 *
 * `#13-#40` (or `#44`) undoes the active fold that covers that range; `cl-7` undoes every fold of that cleanup. From the
 * next request the originals are in the context again. Records a `cleanup` event with status "unfolded" so the card
 * shows that the model brought it back.
 * @param opts.agentId Agent whose fold is undone.
 * @param opts.target `#from-#to`, `#idx` or `cl-<id>`.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose fold is undone. */
        agentId: string;
        /** `#from-#to`, `#idx` or `cl-<id>`. */
        target: string;
    },
): Promise<{ ok: true; unfolded: string[]; tokens: number } | { ok: false; reason: string }> {
    const t = String(opts.target ?? "").trim();
    const cl = /^cl-(\d+)$/i.exec(t);
    const range = /^#(\d+)(?:\s*-\s*#?(\d+))?$/.exec(t);
    let rows: any[];
    if (cl) rows = await ctx.fns.procs.db.select({ sql: "SELECT id, from_idx, to_idx, tokens, cleanup_id FROM agent_folds WHERE agent_id = ? AND cleanup_id = ? AND undone_at IS NULL", params: [opts.agentId, Number(cl[1])] }) as any[];
    else if (range) {
        const from = Number(range[1]), to = Number(range[2] ?? range[1]);
        rows = await ctx.fns.procs.db.select({ sql: "SELECT id, from_idx, to_idx, tokens, cleanup_id FROM agent_folds WHERE agent_id = ? AND undone_at IS NULL AND from_idx <= ? AND to_idx >= ?", params: [opts.agentId, to, from] }) as any[];
    } else return { ok: false, reason: 'target must be "#from-#to", "#idx" or "cl-<id>"' };
    if (!rows.length) return { ok: false, reason: `nothing folded at ${t}` };
    const now = Date.now();
    await ctx.fns.procs.db.run({ sql: `UPDATE agent_folds SET undone_at = ? WHERE id IN (${rows.map(() => "?").join(",")})`, params: [now, ...rows.map((r: any) => r.id)] });
    for (const cid of new Set(rows.map((r: any) => Number(r.cleanup_id)))) {
        await ctx.fns.session.appendEvent({ id: opts.agentId, event: { type: "cleanup", agentId: opts.agentId, cleanupId: cid, status: "unfolded", folds: rows.filter((r: any) => Number(r.cleanup_id) === cid).map((r: any) => [Number(r.from_idx), Number(r.to_idx)]) } }).catch(() => undefined);
    }
    return { ok: true, unfolded: rows.map((r: any) => `#${r.from_idx}-#${r.to_idx}`), tokens: rows.reduce((n: number, r: any) => n + Number(r.tokens ?? 0), 0) };
}
