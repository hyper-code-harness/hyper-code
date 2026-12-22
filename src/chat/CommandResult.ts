// What a chat command's run() may return; every field is optional.
export type CommandResult = {
    /** A toast shown in this chat. */
    notice?: string;
    /** Canvas args to open (the same args canvas.show takes). */
    canvas?: Record<string, unknown>;
    /** Text sent to the agent after all, as if the person had typed it. */
    message?: string;
};
