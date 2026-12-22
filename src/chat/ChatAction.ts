// What a `$selection_<name>.ts` or `$messageaction_<name>.ts` file default-exports: one button the chat shows over
// selected text of an agent reply (selection) or one item of a message's right-click menu (messageaction).
// The core runs it on the server and applies what it returns (see docs/chat-extension-points.md).
export type ChatAction = {
    /** Button or menu text. */
    label: string;
    /** Phosphor icon name without the "ph-" prefix. */
    icon?: string;
    /** Position among the other actions, lower first. @default 100 */
    order?: number;
    /** Message actions only: whose messages show it. @default ["agent", "user"] */
    roles?: Array<"agent" | "user">;
    /** Runs on the server with the person's session; 30 s at most. */
    run: (ctx: Context, session: Session | null, input: types.chat.ChatActionInput) => types.chat.ChatActionResult | void | Promise<types.chat.ChatActionResult | void>;
};
