// /btw <question> (or /side): ask aside — a hidden fork of this chat answers, the answer shows up here as a
// block the main agent does not see, and the fork is archived.
export default {
    description: "Ask a side question; the answer appears here as a block the agent does not see",
    hint: "<question>",
    aliases: ["btw"],
    order: 50,
    run: async (ctx: Context, _session: Session | null, input: types.chat.CommandInput): Promise<types.chat.CommandResult> => {
        if (!input.args.trim()) return { notice: "Ask a question: /btw what does this mean?" };
        await ctx.fns.side.ask({ agentId: input.agentId, question: input.args });
        return {};
    },
} satisfies types.chat.Command;
