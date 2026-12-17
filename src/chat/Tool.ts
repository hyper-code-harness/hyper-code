// A control of the message box — what a `$chattool_<name>.ts` file default-exports. Tools sit in the box's bar
// right before the send button (dictation's microphone); the box belongs to the core, the tool owns what it draws.
//
// Same contract as a header button: render runs on every box render with a 1.5 s timeout; a throw, a timeout or
// null only leaves this tool out — e.g. a tool that is not set up on this instance returns null and is not shown.
// Order and hiding come from the chat.layout setting ("tools").
export type Tool = {
    /** Position among the tools, lower first; ties are broken by id. @default 100 */
    order?: number;
    /** Draws the tool: trusted HTML, an item description (types.chat.Item), or null/"" to show nothing. */
    render: (ctx: Context, session: Session | null, context: types.chat.RenderContext) => string | types.chat.Item | null | Promise<string | types.chat.Item | null>;
};
