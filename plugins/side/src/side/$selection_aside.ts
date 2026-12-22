// Selection button "Ask aside": open a side chat with the selected text quoted, ready for a question.
export default {
    label: "Ask aside",
    icon: "chats-circle",
    order: 20,
    run: async (ctx: Context, _session: Session | null, input: types.chat.ChatActionInput): Promise<types.chat.ChatActionResult> => {
        await ctx.fns.side.start({ agentId: input.agentId, quote: input.text, messageIdx: input.messageIdx });
        return {};
    },
} satisfies types.chat.ChatAction;
