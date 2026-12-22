// What a `$command_<name>.ts` file default-exports: a `/name` the person can type in the message box.
// The core runs it instead of sending the text to the agent (see docs/chat-extension-points.md).
export type Command = {
    /** One line shown in the "/" suggestions. */
    description: string;
    /** Argument placeholder shown after the name, e.g. "<question>". */
    hint?: string;
    /** Other names that run the same command, e.g. ["btw"]. */
    aliases?: string[];
    /** Position in the suggestions, lower first. @default 100 */
    order?: number;
    /** Runs on the server with the person's session; 30 s at most, start a job for longer work. */
    run: (ctx: Context, session: Session | null, input: types.chat.CommandInput) => types.chat.CommandResult | void | Promise<types.chat.CommandResult | void>;
};
