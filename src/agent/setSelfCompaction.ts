/**
 * Turns self-compaction mode on or off for one agent
 *
 * Writes the per-agent override agent.selfCompaction (settings scope agent); enabled: null removes the override so the global default applies. Existing folds stay either way. Records a self_compaction_changed event and refreshes the agent's meta panel.
 * @param opts.id Agent to switch.
 * @param opts.enabled true / false, or null to follow the global default.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Agent to switch. */
        id: string;
        /** true / false, or null to follow the global default. */
        enabled: boolean | null;
    },
): Promise<{ enabled: boolean; override: boolean | null }> {
    // Fail loudly on a wrong call: an empty id once wrote the override with scope_id '' — the mode for everyone.
    const extra = Object.keys(opts ?? {}).filter((k) => k !== "id" && k !== "enabled");
    if (extra.length) throw new Error(`agent.setSelfCompaction: unknown option ${extra.join(", ")} — pass { id, enabled }`);
    if (typeof opts.id !== "string" || !opts.id.trim()) throw new Error("agent.setSelfCompaction: id is required — pass { id, enabled }");
    if (opts.enabled !== true && opts.enabled !== false && opts.enabled !== null) throw new Error("agent.setSelfCompaction: enabled must be true, false or null");
    const exists = (await ctx.fns.procs.db.select({ sql: "SELECT 1 FROM agents WHERE id = ?", params: [opts.id] }) as any[]).length > 0;
    if (!exists) throw new Error(`agent.setSelfCompaction: no agent ${opts.id}`);
    if (opts.enabled === null) await ctx.fns.settings.remove({ module: "agent", scopeType: "agent", scopeId: opts.id, key: "selfCompaction" });
        else await ctx.fns.settings.set({ module: "agent", scopeType: "agent", scopeId: opts.id, key: "selfCompaction", value: opts.enabled === true });
        const cfg = await ctx.fns.agent.selfCompactionConfig({ agentId: opts.id });
        await ctx.fns.session.appendEvent({ id: opts.id, event: { type: "self_compaction_changed", enabled: cfg.enabled, override: opts.enabled } }).catch(() => undefined);
        ctx.fns.events.refreshAgentMeta({ agentId: opts.id, section: "all", reason: "self-compaction" });
        return { enabled: cfg.enabled, override: opts.enabled };
}
