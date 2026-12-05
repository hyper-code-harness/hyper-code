/**
 * Lists stored secret references and safe metadata without decrypting values
 *
 * Returns secret:// references, source, version and timestamps from encrypted local storage and from plugged-in remote stores (secrets.provider.<ns>, e.g. hn). Use to discover whether credentials already exist before asking a human. Never reads, decrypts or returns secret values or ciphertext.
 * @param opts.namespace Optional exact namespace filter, such as google.
 * @param opts.query Optional case-insensitive substring matched against namespace and name.
 * @param opts.limit Maximum entries returned. @default 100 @minimum 1 @maximum 500
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Optional exact namespace filter, such as google. */
        namespace?: string;
        /** Optional case-insensitive substring matched against namespace and name. */
        query?: string;
        /** Maximum entries returned. @default 100 @minimum 1 @maximum 500 */
        limit?: number;
    },
): Promise<Array<{ ref: string; namespace: string; name: string; source: string; version: number; createdAt: number; updatedAt: number }>> {
    const namespace = String(opts.namespace ?? "").trim();
    const query = String(opts.query ?? "").trim().toLowerCase();
    if (namespace && !/^[A-Za-z0-9][\w.-]*$/.test(namespace)) throw new Error("invalid secret namespace");
    const limit = Math.max(1, Math.min(500, Math.floor(opts.limit ?? 100)));
    const rows = await ctx.fns.procs.db.select({
      sql: `SELECT namespace,name,source,version,created_at AS "createdAt",updated_at AS "updatedAt"
            FROM local_secrets
            WHERE (? = '' OR namespace = ?)
              AND (? = '' OR lower(namespace || '/' || name) LIKE ? ESCAPE '\\')
            ORDER BY namespace,name LIMIT ?`,
      params: [namespace, namespace, query, query ? `%${query.replace(/[\%_]/g, "\\$&")}%` : "", limit],
    }) as any[];
    const local = rows.map(row => ({ ref: `secret://${row.namespace}/${row.name}`, namespace: String(row.namespace), name: String(row.name), source: String(row.source), version: Number(row.version), createdAt: Number(row.createdAt), updatedAt: Number(row.updatedAt) }));
    // Remote stores (secrets/$point_provider.ts) add their references; one that is down is skipped, not fatal.
    const stores: string[] = await ctx.fns.secrets.store({ op: "stores" });
    const remote: typeof local = [];
    for (const ns of stores) {
        if (namespace && namespace !== ns) continue;
        const answer: any = await ctx.fns.secrets.store({ op: "list", namespace: ns, args: { query: opts.query ?? "", limit } }).catch(() => null);
        for (const it of Array.isArray(answer?.items) ? answer.items : []) {
            const ref = String(it?.ref ?? "");
            if (!ref.startsWith(`secret://${ns}/`)) continue;
            remote.push({ ref, namespace: ns, name: String(it.name ?? ref.slice(`secret://${ns}/`.length)), source: String(it.source ?? ns), version: Number(it.version ?? 1), createdAt: Number(it.createdAt ?? it.updatedAt ?? 0), updatedAt: Number(it.updatedAt ?? 0) });
        }
    }
    return [...local, ...remote].slice(0, limit);
}
