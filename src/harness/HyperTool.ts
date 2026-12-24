/** A Hyper tool offered to a foreign agent next to its own tools. `call` checks rights and runs it in Hyper. */
export type HyperTool = {
    name: string;
    description: string;
    input_schema: Record<string, any>;
    /** `signal` lets an adapter end a call nobody waits for any more; Stop ends it in any case. */
    call: (args: any, signal?: AbortSignal) => Promise<{ output: string; isError: boolean; /** Pictures the tool returned, for an adapter that can pass them on. */ content?: types.tools.Content[]; inlineLimit?: number }>;
};
