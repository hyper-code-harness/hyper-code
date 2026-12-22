// What a chat action's run() receives.
export type ChatActionInput = {
    /** "selection" for a button over selected text, "messageaction" for a message menu item. */
    kind: "selection" | "messageaction";
    /** Chat the action was pressed in. */
    agentId: string;
    /** Index of the message it was pressed on (messages.idx). */
    messageIdx: number;
    /** Selection: the selected text (at most 16 KB). Message action: the message's text. */
    text: string;
    /** Idempotency key of the press; empty when the client sent none. */
    requestId: string;
};
