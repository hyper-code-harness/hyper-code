export type Agent = {
    id: string;
    model: string;
    title: string;
    /** Chat avatar: sanitized SVG markup set by chat.setIcon; null/undefined shows the model logo. */
    icon?: string | null;
    /** Durable preference for model-side reasoning intensity. */
    reasoningEffort?: types.llm.ReasoningEffort;
    workspaceDir: string;
    /** SSH host alias the workspace lives on (see remote.servers); empty/undefined = local. When set, workspaceDir is a path on that host. */
    workspaceHost?: string;
    systemPrompt: string;
    /** Name of the base system prompt (agent.systemPrompts); empty means full. */
    systemPromptName?: string;
    /** A one-off base prompt given at creation; when set it is used instead of systemPromptName. */
    systemPromptCore?: string;
    /** Narrow this agent to a subset of the declared tools (wire names). Unset
     *  = every loaded tool. What is excluded here never reaches the prompt or
     *  the provider's tool list, so it costs no prefix tokens either. */
    tools?: string[];
    /** Free-form JSON a plugin keeps on this chat (profile, role…), persisted as is in agents.meta.
     *  Core never reads inside it; it is handed to agent.basePrompt answers. null/undefined = none. */
    meta?: Record<string, any> | null;
    messages: types.session.Message[];                        // synchronized runtime view of DB-backed transcript
    events: any[];                          // synchronized runtime view of DB-backed event trace
    cursors: Record<string, number>;
    subscribers: Set<(ev: any, signal?: AbortSignal) => void>;
    waiters: Array<() => void>;
    isStreaming: boolean;
    abortController: AbortController | null;
    /** Cancels only the current provider sampling request when new user input arrives. */
    samplingAbortController?: AbortController | null;
    /** Set when a user steer arrives mid-turn so unstarted sibling tool calls yield to the next model turn. */
    steerRequested?: boolean;
    scratchpad: Record<string, any>;
    parentId?: string | null;
    statusLine?: string;
    /** Selects inherited global text, a local replacement, or no user status line. */
    statusLineMode?: "global" | "custom" | "off";
    /** Controls where the agent is listed; it is not an access-control boundary. */
    visibility?: "nav" | "team" | "hidden";
    /** Id of the user who created the agent; background runs act on their behalf. Recording only, not access control. */
    createdBy?: string | null;
    statusLineEvery?: number;
    forkOffset?: number | null;
    sleepContext?: Record<string, any> | null;
    currentJobId?: string | null;
    /** Inject compact hybrid-search function candidates for new user prompts. */
    functionRagEnabled?: boolean;
    /** Rerank retrieved function candidates with Jev before injecting them. */
    /** Independently gate runtime-function retrieval before search; new agents default off. */
    functionRagGateEnabled?: boolean;
    jevRerankEnabled?: boolean;
    goal?: Record<string, any> | null;
    drainPromise?: Promise<any> | null;
    wakeAt?: number | null;
    wakeReason?: string | null;
};
