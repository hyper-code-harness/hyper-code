/**
 * Parses a person-or-agent reference `user:<id>` / `agent:<id>` and checks that it exists
 *
 * A bare id is accepted when it names exactly one existing agent or user. Throws on an unknown or ambiguous reference.
 * @param opts.ref Reference as written by a caller, e.g. `agent:cfzh` or `user:niquola`.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Reference as written by a caller, e.g. `agent:cfzh` or `user:niquola`. */
    ref: string;
}): Promise<{ type: "user" | "agent"; id: string }> {
    const raw = String(opts.ref ?? "").trim();
    const m = /^(user|agent):(.+)$/.exec(raw);
    const exists = async (type: "user" | "agent", id: string) => (await ctx.fns.procs.db.select({
        sql: type === "user" ? "SELECT 1 FROM users WHERE id = ?" : "SELECT 1 FROM agents WHERE id = ?", params: [id],
    })).length > 0;
    if (m) {
        const type = m[1] as "user" | "agent", id = m[2]!;
        if (!await exists(type, id)) throw new Error(`issues: unknown ${type} ${id}`);
        return { type, id };
    }
    const asUser = await exists("user", raw), asAgent = await exists("agent", raw);
    if (asUser === asAgent) throw new Error(`issues: ${asUser ? "ambiguous" : "unknown"} assignee ${raw} — write user:<id> or agent:<id>`);
    return { type: asUser ? "user" : "agent", id: raw };
}
