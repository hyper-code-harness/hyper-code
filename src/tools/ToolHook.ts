export type ToolHook = {
    /** Tool wire names, bare names, registry keys, or `"*"` to match all tools. Defaults to `"*"`. */
    match?: string[] | string;
    /** Execution priority (ascending; lower runs first). Defaults to 100. */
    priority?: number;
    /** Transform tool arguments before schema validation and execution. */
    before?: (
        ctx: Context,
        payload: {
            tool: string;
            args: Record<string, unknown>;
            agent?: types.agent.Agent;
        },
    ) => Promise<{ args?: Record<string, unknown> } | void> | { args?: Record<string, unknown> } | void;
    /** Transform tool results after execution. */
    after?: (
        ctx: Context,
        payload: {
            tool: string;
            args: Record<string, unknown>;
            result: types.tools.ToolCallResult;
            agent?: types.agent.Agent;
        },
    ) => Promise<{ result?: Partial<types.tools.ToolCallResult> } | Partial<types.tools.ToolCallResult> | void>
        | { result?: Partial<types.tools.ToolCallResult> }
        | Partial<types.tools.ToolCallResult>
        | void;
};
