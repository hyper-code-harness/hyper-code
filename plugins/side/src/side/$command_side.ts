// /side <question> (or /btw): ask in a side chat beside this one; the main conversation does not see it.
export default {
    description: "Ask a side question in a hidden fork of this chat, opened on the canvas",
    hint: "<question>",
    aliases: ["btw"],
    order: 50,
    run: async (ctx: Context, _session: Session | null, input: types.chat.CommandInput): Promise<types.chat.CommandResult> => {
        const out = await ctx.fns.side.start({ agentId: input.agentId, ...(input.args ? { question: input.args } : {}) });
        return out.sent ? {} : { notice: "Side chat opened — ask your question there" };
    },
} satisfies types.chat.Command;
