/**
 * One foreign agent with its own loop and tools (agy, …): runs one whole turn, stops on `signal` and always cleans up
 * after itself. An adapter only translates a protocol: it knows nothing of Postgres, plans or folds — harness.turn
 * owns those. When the session to continue is gone it throws an error with `sessionMissing: true` before onSession.
 */
export type Adapter = (opts: {
    /** Session to continue; null starts a new one. */
    sessionId: string | null;
    workspace: string;
    model: string;
    /** Account of the provider, "default" when the model names none. */
    account: string;
    prompt: string;
    /** Pictures the prompt refers to as [image 1], [image 2], … in this order; data is base64. */
    images?: Array<{ data: string; mimeType: string }>;
    /** Files outside the workspace it may read: what the person attached to this chat. */
    readable?: string[];
    /** Whether the chat lets the agent use its own tools of this ACP kind (read, edit, execute, …); none when omitted. */
    allows?: (kind: string) => boolean;
    tools: types.harness.HyperTool[];
    signal: AbortSignal;
    /** Awaited with the session id BEFORE the prompt is sent, so a crash cannot lose what was sent where. */
    onSession: (id: string) => Promise<void>;
    /** For a result: the text as the chat keeps it, a long one shortened with a reference to the whole. */
    emit: (event: types.harness.AgentEvent) => Promise<string | void>;
}) => Promise<{ text: string; usage: Record<string, number> | null }>;
