/**
 * Runs one read-only SELECT over the history tables: messages, agent_folds, agent_cleanups
 *
 * A plain read-only transaction on the main pool, always rolled back, with a statement timeout and capped output. There is
 * no row filter: the caller adds `WHERE agent_id = '<id>'` itself. Long cell values are cut to `maxChars` (full text through
 * agent.recall); at most `maxRows` rows.
 * @param opts.agentId Agent asking (kept for the call shape; the query filters itself).
 * @param opts.sql One SELECT (or WITH … SELECT), e.g. `SELECT idx, role, left(content, 200) FROM messages WHERE agent_id = 'cfiz' ORDER BY idx DESC LIMIT 20`.
 * @param opts.maxRows Row limit. @default 50 @maximum 500
 * @param opts.maxChars Characters kept per cell. @default 400 @maximum 4000
 * @param opts.timeoutMs Statement timeout. @default 5000 @maximum 20000
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent asking (kept for the call shape; the query filters itself). */
        agentId: string;
        /** One SELECT (or WITH … SELECT) over messages / agent_folds / agent_cleanups. */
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

    const pool: any = await ctx.fns.procs.db.conn();
    let out: { names: string[]; values: unknown[][] } | null = null;
    try {
        await pool.begin("read only", async (tx: any) => {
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
