// What a chat command's run() receives.
export type CommandInput = {
    /** Chat the command was typed in. */
    agentId: string;
    /** The name as typed (an alias stays an alias). */
    name: string;
    /** Everything after the name, trimmed. */
    args: string;
    /** The whole message as typed. */
    text: string;
    /** Idempotency key of the submission; empty when the client sent none. */
    requestId: string;
};
