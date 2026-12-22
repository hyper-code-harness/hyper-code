// `/selfcompact [on|off|default]` — switches self-compaction for this chat; never reaches the model.
export default {
    description: "Turn self-compaction on or off for this chat (no argument toggles it)",
    hint: "[on|off|default]",
    order: 900,
    run: async (ctx: Context, _session: Session | null, input: types.chat.CommandInput) => {
        const mode = input.args.toLowerCase();
        if (mode && !["on", "off", "default"].includes(mode)) throw new Error("use on, off or default");
        const before = await ctx.fns.agent.selfCompactionConfig({ agentId: input.agentId });
        const enabled = mode === "on" ? true : mode === "off" ? false : mode === "default" ? null : !before.enabled;
        await ctx.fns.agent.setSelfCompaction({ id: input.agentId, enabled });
        const after = await ctx.fns.agent.selfCompactionConfig({ agentId: input.agentId });
        return { notice: `Self-compaction ${after.enabled ? "on" : "off"}` };
    },
};
