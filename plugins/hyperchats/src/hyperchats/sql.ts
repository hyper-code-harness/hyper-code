/**
 * Runs one read-only SQL query against a remote Hyper's Postgres, if you are an owner there.
 *
 * Use for questions the chat API does not answer: counts, which chats are busy, settings, plugin tables. The remote
 * runs it in a READ ONLY transaction with a 10 s timeout and rolls it back — writes fail in Postgres. Only users with
 * role owner on that Hyper are allowed. Params are `$1`, `$2`…; schema: agents, messages, events, users, kv, settings.
 * @param opts.peer Peer name: from hyperchats.peers or a Hyper name from hyperchats.hypers.
 * @param opts.sql One SELECT / WITH / VALUES query.
 * @param opts.params Values for $1, $2…
 * @param opts.limit Maximum rows. @default 200 @minimum 1 @maximum 2000
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Peer name: from hyperchats.peers or a Hyper name from hyperchats.hypers. */
        peer: string;
        /** One SELECT / WITH / VALUES query. */
        sql: string;
        /** Values for $1, $2… */
        params?: Array<string | number | boolean | null>;
        /** Maximum rows. @default 200 @minimum 1 @maximum 2000 */
        limit?: number;
    },
): Promise<{ columns: string[]; rows: Record<string, unknown>[]; truncated: boolean }> {
    const body = await ctx.fns.hyperchats.request({ peer: opts.peer, path: "/api/mobile/v1/sql", method: "POST", body: { sql: opts.sql, params: opts.params ?? [], limit: Math.max(1, Math.min(2000, opts.limit ?? 200)) } });
    return { columns: body.columns ?? [], rows: body.rows ?? [], truncated: body.truncated === true };
}
