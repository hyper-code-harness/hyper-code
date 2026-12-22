// `$command_<name>.ts` — a `/name` command for the message box (see types.chat.Command). The name typed is the
// file's <name>; the id is `<module>.<name>` (just `<name>` in the chat module).

/**
 * Registers `$command_<name>` files in ctx.state.chat.commands.
 * @param opts.entries The classified command files to register.
 */
export default async function (ctx: Context, _session: Session | null, opts: { entries: any[] }): Promise<void> {
    await ctx.fns.chat.registerCommands({ entries: opts.entries });
}
