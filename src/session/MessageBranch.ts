/** Sibling branch switcher state for a single message in an agent transcript. */
export type MessageBranch = {
    /** Shared branch group identifier linking sibling sessions forked at the same point. */
    groupId: string;
    /** 1-based position of the current agent in chronological branch order. */
    current: number;
    /** Total number of active (non-archived) sibling branches in this group. */
    total: number;
    /** Previous sibling agent identifier, or null when on the first branch. */
    prevAgentId: string | null;
    /** Next sibling agent identifier, or null when on the last branch. */
    nextAgentId: string | null;
    /** Ordered active branches belonging to this group. */
    branches: Array<{ agentId: string; messageIdx: number }>;
};
