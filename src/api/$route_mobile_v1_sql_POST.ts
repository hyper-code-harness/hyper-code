/**
 * Read-only SQL over this Hyper's Postgres for its owners (API clients: another Hyper over hypermesh, scripts).
 *
 * Body `{ sql, params?, limit? }`: one query (SELECT / WITH / VALUES / TABLE, `$1`… for params), run inside a READ ONLY transaction with a 10 s statement timeout,
 * always rolled back; any write fails in Postgres itself. Only users with role owner may call it — the database
 * holds everyone's chats and settings. Returns `{ columns, rows, truncated }`, at most `limit` rows (default 200,
 * max 2000). Logs who ran it and how long it took, never the query text.
 */
export default async function (ctx: Context, session: Session | null, opts: { req: Request; params: Record<string, string> }) {
    const me = (session as any)?.user as types.auth.User | undefined;
    if (!me || me.role !== "owner") return Response.json({ error: "forbidden", message: "Only owners of this Hyper may run SQL" }, { status: 403 });
    let body: any;
    try { body = await opts.req.json(); } catch { return Response.json({ error: "invalid_json", message: "Expected JSON" }, { status: 400 }); }
    const sql = typeof body?.sql === "string" ? body.sql.trim().replace(/;\s*$/, "") : "";
    if (!sql) return Response.json({ error: "empty_sql", message: "sql is required" }, { status: 400 });
    if (sql.length > 20_000) return Response.json({ error: "sql_too_long", message: "sql is at most 20000 characters" }, { status: 400 });
    const params = Array.isArray(body?.params) ? body.params : [];
    if (params.length > 100 || params.some((p: unknown) => p !== null && !["string", "number", "boolean"].includes(typeof p))) return Response.json({ error: "bad_params", message: "params: up to 100 strings, numbers, booleans or nulls" }, { status: 400 });
    const limit = Math.max(1, Math.min(2000, Number(body?.limit) || 200));
    const pool: any = await ctx.fns.procs.db.conn();
    const started = Date.now();
    let rows: any[] = [];
    let error: string | null = null;
    const rollback = new Error("hyper:sql-rollback");
    try {
        await pool.begin(async (tx: any) => {
            await tx.unsafe("SET TRANSACTION READ ONLY");
            await tx.unsafe("SET LOCAL statement_timeout = 10000");
            // Wrapped as a sub-select with the row cap as one more parameter: there is always a parameter, so the
            // text goes through the extended protocol, which refuses several statements (no "; COMMIT; …" escape
            // from the read-only transaction), and a sub-select refuses anything but a query.
            rows = await tx.unsafe(`SELECT * FROM (${sql}\n) AS q LIMIT $${params.length + 1}`, [...params, limit + 1]);
            throw rollback;
        });
    } catch (e: any) {
        if (e !== rollback) error = String(e?.message ?? e).slice(0, 500);
    }
    ctx.fns.procs.log.info({ event: "api.sql", user: me.id, ok: !error, ms: Date.now() - started });
    if (error) return Response.json({ error: "sql_error", message: error }, { status: 400 });
    const list = Array.isArray(rows) ? [...rows] : [];
    const columns = list.length ? Object.keys(list[0]) : ((rows as any)?.columns ?? []).map((c: any) => String(c.name));
    return Response.json({ version: 1, columns, rows: list.slice(0, limit), truncated: list.length > limit });
}
