/**
 * Lists the registered chat actions of one kind in display order (order, then label).
 *
 * Use to render the selection panel or the extra items of a message menu; a role narrows message actions to the
 * ones declared for that speaker.
 * @param opts.kind Selection buttons or message menu items.
 * @param opts.role Message actions only: the speaker of the message the menu belongs to.
 */
export default function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Selection buttons or message menu items. */
        kind: "selection" | "messageaction";
        /** Message actions only: the speaker of the message the menu belongs to. */
        role?: "agent" | "user";
    },
): types.chat.RegisteredChatAction[] {
    const byId: Record<string, types.chat.RegisteredChatAction> = (ctx.state as any).chat?.actions?.[opts.kind] ?? {};
    return Object.values(byId)
        .filter(a => !opts.role || !a.roles || a.roles.includes(opts.role))
        .sort((a, b) => Number(a.order ?? 100) - Number(b.order ?? 100) || String(a.label).localeCompare(String(b.label)));
}
