// Selection button "Ask aside": a hidden fork explains the selected text; the answer shows up as a btw block.
export default {
    label: "Ask aside",
    icon: "chats-circle",
    order: 20,
    run: async (ctx: Context, _session: Session | null, input: types.chat.ChatActionInput): Promise<types.chat.ChatActionResult> => {
        await ctx.fns.side.ask({ agentId: input.agentId, quote: input.text, messageIdx: input.messageIdx });
        return {};
    },
} satisfies types.chat.ChatAction;
