/**
 * Tool entry for `historySql`: one read-only SELECT over the calling agent's own history (my_messages, my_cleanups)
 * @param opts.sql One SELECT over my_messages / my_cleanups.
 * @param opts.maxRows Row limit. @default 50 @maximum 500
 */
export default async function (ctx: Context, session: Session | null, opts: {
    /** One SELECT over my_messages / my_cleanups. */ sql: string;
    /** Row limit. @default 50 @maximum 500 */ maxRows?: number;
}): Promise<string> {
    // A sleep turn runs in a hidden fork and tidies its parent: act on the parent.
    const agentId = (session?.agent?.scratchpad as any)?.sleepFor ?? session?.agent?.id ?? session?.agentId;
    if (!agentId) return "Error: historySql needs a calling agent";
    try {
        const r = await ctx.fns.agent.historySql({ agentId, sql: opts.sql, maxRows: opts.maxRows });
        if (!r.rows.length) return `(no rows · ${r.ms} ms)`;
        const lines = r.rows.map((row) => r.columns.map((c) => { const v = row[c]; return v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v).replace(/\s+/g, " "); }).join(" | "));
        return [r.columns.join(" | "), ...lines, `(${r.rows.length} rows${r.truncated ? ", more — add LIMIT/WHERE" : ""} · ${r.ms} ms)`].join("\n");
    } catch (error: any) {
        return `Error: ${String(error?.message ?? error)}`;
    }
}
