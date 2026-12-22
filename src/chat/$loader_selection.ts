// `$selection_<name>.ts` — a button over selected text of an agent reply (see types.chat.ChatAction).
/**
 * Registers `$selection_<name>` files in ctx.state.chat.actions.selection.
 * @param opts.entries The classified selection files to register.
 */
export default async function (ctx: Context, _session: Session | null, opts: { entries: any[] }): Promise<void> {
    await ctx.fns.chat.registerActions({ kind: "selection", entries: opts.entries });
}
