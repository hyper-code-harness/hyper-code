/** What a foreign agent reports while it runs its own turn. Actions are already being executed by that agent. */
export type AgentEvent =
    | { type: "text" | "thinking"; delta: string }
    | { type: "action"; id: string; name: string; args: any }
    | { type: "result"; id: string; output: string; isError: boolean; inlineLimit?: number };
