// /fork [title]: branch this chat into a new visible chat that shares the history so far and opens it.
// The fork starts without this chat's working state (plan, goal, delegation…), see session.fork.
export default {
    description: "Fork this chat into a new chat with the same history and open it",
    hint: "[title]",
    order: 800,
    run: async (ctx: Context, _session: Session | null, input: types.chat.CommandInput): Promise<types.chat.CommandResult> => {
        const title = input.args.trim();
        const child: any = await ctx.fns.session.fork({ id: input.agentId, ...(title ? { title } : {}) });
        await ctx.fns.ui.openAgent({ agentId: child.id });
        return { notice: `Forked into ${child.title ?? child.id} (${child.id})` };
    },
} satisfies types.chat.Command;
