// `$messageaction_<name>.ts` — an item of a chat message's right-click menu (see types.chat.ChatAction).
/**
 * Registers `$messageaction_<name>` files in ctx.state.chat.actions.messageaction.
 * @param opts.entries The classified message action files to register.
 */
export default async function (ctx: Context, _session: Session | null, opts: { entries: any[] }): Promise<void> {
    await ctx.fns.chat.registerActions({ kind: "messageaction", entries: opts.entries });
}
