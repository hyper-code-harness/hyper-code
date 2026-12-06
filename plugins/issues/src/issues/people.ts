/**
 * Resolves `user:<id>` / `agent:<id>` references to names and faces for drawing
 *
 * Unknown references come back with the id as the name, so a deleted agent still shows something.
 * @param opts.refs References to resolve.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** References to resolve. */
    refs: string[];
}): Promise<Record<string, types.issues.Person>> {
    const refs = [...new Set(opts.refs.filter(Boolean))];
    const ids = (kind: string) => refs.filter(r => r.startsWith(kind + ":")).map(r => r.slice(kind.length + 1));
    const out: Record<string, types.issues.Person> = {};
    for (const r of refs) { const [kind, ...rest] = r.split(":"); out[r] = { ref: r, kind: kind as any, name: rest.join(":") || r }; }
    const users = ids("user"), agents = ids("agent");
    if (users.length) for (const u of await ctx.fns.procs.db.select({ sql: "SELECT id, name, email, picture FROM users WHERE id = ANY(?::text[])", params: [users] }) as any[])
        out[`user:${u.id}`] = { ref: `user:${u.id}`, kind: "user", name: u.name || u.email || u.id, picture: u.picture };
    if (agents.length) for (const a of await ctx.fns.procs.db.select({ sql: "SELECT id, title, model, icon, run_state FROM agents WHERE id = ANY(?::text[])", params: [agents] }) as any[])
        out[`agent:${a.id}`] = { ref: `agent:${a.id}`, kind: "agent", name: a.title || a.id, model: a.model, icon: a.icon, running: a.run_state === "running" };
    if (out["system:system"]) out["system:system"].name = "System";
    return out;
}
