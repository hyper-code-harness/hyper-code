/**
 * Brings an archived agent back when somebody writes to it
 *
 * Call right before storing a message a person or another agent wrote to an agent (chat submit, the mobile API, agent.message, agent.ask): an archived recipient is unarchived, so it is on the rail again, loads like any agent and the worker runs the turn. Does nothing for an agent that is not archived or does not exist. Not for system notifications (agent.deliver: finished jobs, schedules, team updates) — those reach an archived agent without waking it. Jobs cancelled when the agent was archived are not restored. A delegated child that comes back refreshes its parent's Team panel.
 * @param opts.id Agent the message is addressed to.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Agent the message is addressed to. */
        id: string;
    },
): Promise<{ unarchived: boolean }> {
    const id = String(opts.id ?? "").trim();
        if (!id) return { unarchived: false };
        const rows = (await ctx.fns.procs.db.select({ sql: "SELECT parent_id FROM agents WHERE id = ? AND archived_at IS NOT NULL", params: [id] })) as any[];
        if (!rows[0]) return { unarchived: false };
        const { ok } = await ctx.fns.session.unarchive({ id });
        if (ok && rows[0].parent_id) ctx.fns.events.refreshAgentMeta({ agentId: String(rows[0].parent_id), section: "team", reason: "team-unarchive" });
        return { unarchived: ok };
}
