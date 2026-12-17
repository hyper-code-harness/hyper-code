// `$chattool_<name>.ts` — a control of the chat's message box, before send (see types.chat.Tool). Id is
// `<module>.<name>` (dictation/$chattool_mic.ts → dictation.mic; in the chat module itself just `<name>`).

/**
 * Registers `$chattool_<name>` files in ctx.state.chat.parts.
 * @param opts.entries The classified message box tool files to register.
 */
export default async function (ctx: Context, _session: Session | null, opts: { entries: any[] }): Promise<void> {
    await ctx.fns.chat.register({ kind: "tool", entries: opts.entries });
}
