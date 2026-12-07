/**
 * Runs one read-only SELECT over the agent's own history: views my_messages and my_cleanups
 *
 * Runs on a separate login as the role `history_reader` (agent.historyReader), in a read-only transaction that is always
 * rolled back, with a statement timeout. The role can read only the views history.my_messages / history.my_cleanups, which
 * show the calling agent's line (own rows plus a fork's inherited prefix) granted to the reader's backend pid for this one
 * query — nothing of other agents, no other table, and it cannot switch roles. `my_messages(idx, role, type, tool, args, size,
 * ts, author, folded, content)`: `tool`/`args` joined from the assistant's tool_calls, `size` ≈ tokens (images by size),
 * `folded` the cleanup id when the row is inside an active fold. `my_cleanups(id, reason, status, before_tokens,
 * after_tokens, created_at, finished_at, undone, folds)` with `folds` as JSON (from, to, tokens, summary, constraints).
 * `snippet(content, term, width)` cuts text around a hit; the paradedb `@@@` operator works on content.
 * Long cell values are cut to `maxChars` (full text through agent.recall); at most `maxRows` rows.
 * @param opts.agentId Agent whose history is read.
 * @param opts.sql One SELECT (or WITH … SELECT) over my_messages / my_cleanups.
 * @param opts.maxRows Row limit. @default 50 @maximum 500
 * @param opts.maxChars Characters kept per cell. @default 400 @maximum 4000
 * @param opts.timeoutMs Statement timeout. @default 5000 @maximum 20000
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose history is read. */
        agentId: string;
        /** One SELECT (or WITH … SELECT) over my_messages / my_cleanups. */
        sql: string;
        /** Row limit. @default 50 @maximum 500 */
        maxRows?: number;
        /** Characters kept per cell. @default 400 @maximum 4000 */
        maxChars?: number;
        /** Statement timeout. @default 5000 @maximum 20000 */
        timeoutMs?: number;
    },
): Promise<{ columns: string[]; rows: Record<string, unknown>[]; truncated: boolean; ms: number }> {
    const started = Date.now();
    const sql = String(opts.sql ?? "").trim().replace(/;\s*$/, "");
    if (!/^(select|with)\b/i.test(sql)) throw new Error("historySql: only one SELECT (or WITH … SELECT) is allowed");
    if (sql.includes(";")) throw new Error("historySql: one statement only — remove the ';'");
    const maxRows = Math.max(1, Math.min(500, Math.floor(Number(opts.maxRows ?? 50))));
    const maxChars = Math.max(40, Math.min(4000, Math.floor(Number(opts.maxChars ?? 400))));
    const timeout = Math.max(200, Math.min(20000, Math.floor(Number(opts.timeoutMs ?? 5000))));

    // The agent's line: own rows, then each ancestor up to the fork point.
    const line: Array<{ id: string; upTo: number | null }> = [{ id: opts.agentId, upTo: null }];
    for (let cur = opts.agentId, i = 0; i < 8; i++) {
        const r = (await ctx.fns.procs.db.select({ sql: "SELECT parent_id, fork_offset FROM agents WHERE id = ?", params: [cur] }) as any[])[0];
        if (!r?.parent_id || r.fork_offset == null) break;
        line.push({ id: String(r.parent_id), upTo: Number(r.fork_offset) - 1 });
        cur = String(r.parent_id);
    }
    const reader = await ctx.fns.agent.historyReader({});
    let out: { names: string[]; values: unknown[][] } | null = null;
    let pid: number | null = null;
    try {
        await reader.begin("read only", async (tx: any) => {
            pid = Number((await tx.unsafe("SELECT pg_backend_pid() AS pid"))[0].pid);
            // The grant is written by the main pool (hyper) for THIS backend pid; the reader cannot write or forge it.
            await ctx.fns.procs.db.run({
                sql: "INSERT INTO history.grants (pid, agent_id, line, expires_at) VALUES (?, ?, ?::jsonb, ?) ON CONFLICT (pid) DO UPDATE SET agent_id = excluded.agent_id, line = excluded.line, expires_at = excluded.expires_at",
                params: [pid, opts.agentId, JSON.stringify(line), Date.now() + timeout + 2000],
            });
            await tx.unsafe(`SET LOCAL statement_timeout = ${timeout}`);
            await tx.unsafe(`DECLARE history_cursor NO SCROLL CURSOR FOR ${sql}`);
            const result: any = await tx.unsafe(`FETCH FORWARD ${maxRows + 1} FROM history_cursor`).values();
            const columns: Array<{ name: string }> = result.statement?.columns ?? result.columns ?? [];
            throw Object.assign(new Error("__history_rollback__"), { payload: { names: columns.map((c) => String(c.name)), values: result as unknown[][] } });
        });
    } catch (error: any) {
        if (error?.message === "__history_rollback__") out = error.payload;
        else if (error?.errno === "57014" || /statement timeout/i.test(String(error?.message))) throw new Error(`historySql: timeout after ${timeout} ms — narrow the query or add LIMIT`);
        else throw new Error(`historySql: ${String(error?.message ?? error).slice(0, 300)}`);
    } finally {
        if (pid != null) await ctx.fns.procs.db.run({ sql: "DELETE FROM history.grants WHERE pid = ?", params: [pid] }).catch(() => undefined);
    }
    const cut = (v: unknown): unknown => {
        if (typeof v === "string") return v.length > maxChars ? v.slice(0, maxChars) + `… [+${v.length - maxChars} chars]` : v;
        if (typeof v === "bigint") return Number(v);
        if (v && typeof v === "object" && !(v instanceof Date)) { const s = JSON.stringify(v); return s.length > maxChars ? s.slice(0, maxChars) + `… [+${s.length - maxChars} chars]` : v; }
        return v;
    };
    const names = out!.names;
    const truncated = out!.values.length > maxRows;
    const rows = out!.values.slice(0, maxRows).map((vals) => Object.fromEntries(names.map((n, i) => [n, cut(vals[i])])));
    return { columns: names, rows, truncated, ms: Date.now() - started };
}
