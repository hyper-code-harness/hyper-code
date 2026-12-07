import { SQL } from "bun";

/**
 * Returns the pool that logs in as the `history_reader` role, setting its password on first use
 *
 * Use only from agent.historySql. Same server and database as DATABASE_URL, different login: the role can read only
 * history.my_messages / history.my_cleanups, which show the rows granted to its own backend pid. The password is
 * generated once into secret://hyper/history-reader and set on the role; it is never logged or returned.
 */
export default async function (ctx: Context, _session: Session | null, _opts: {}): Promise<SQL> {
    const ref = "secret://hyper/history-reader";
    let password = await ctx.fns.secrets.get({ ref }).catch(() => null);
    const st = ((ctx.state as any).agentHistory ??= {}) as Record<string, any>;
    if (!password) {
        password = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
        await ctx.fns.secrets.set({ ref, value: password, source: "agent.historyReader" });
        st.passwordSet = false;
    }
    if (!st.passwordSet) {
        try { await ctx.fns.procs.db.exec({ sql: `ALTER ROLE history_reader WITH LOGIN PASSWORD '${String(password).replace(/'/g, "''")}'` }); }
        catch (error: any) { throw new Error(`historySql: reader role unavailable (${String(error?.errno ?? error?.code ?? "error")})`); }
        st.passwordSet = true;
    }
    let base = "";
    try { base = String(ctx.fns.procs.db.url() || ctx.env.DATABASE_URL || ""); } catch { base = String(ctx.env.DATABASE_URL ?? ""); }
    if (!base) throw new Error("historySql: DATABASE_URL is not set");
    const url = new URL(base);
    url.username = "history_reader";
    url.password = "";
    const key = url.toString() + "|" + new Bun.CryptoHasher("sha256").update(String(password)).digest("hex");
    if (st.reader?.key === key) return st.reader.sql as SQL;
    const previous = st.reader?.sql as SQL | undefined;
    const sql = new SQL({ url: url.toString(), username: "history_reader", password: String(password), max: 2, prepare: false, idleTimeout: 60, connectionTimeout: 10 });
    if (ctx.env.NODE_ENV === "test") (((globalThis as any).__hyperTestPools ??= new Set()) as Set<SQL>).add(sql);
    st.reader = { key, sql };
    if (previous) previous.close({ timeout: 5 }).catch(() => undefined);
    return sql;
}
