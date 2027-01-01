/** Result of launching a Hyper agent (and optional Hyper issue) to investigate a Wingbox finding. */
export type InvestigateResult = {
    /** True when an investigation agent was created and its initial prompt was delivered. */
    ok: boolean;
    /** Linked Hyper issue key if created or deduplicated, or null. */
    issueId: string | null;
    /** Relative Hyper UI URL for the linked issue, or null. */
    issueHref: string | null;
    /** Created Hyper agent identifier, or null on failure. */
    agentId: string | null;
    /** Relative Hyper UI URL for the investigating agent chat (`/agent/<id>`), or null. */
    agentHref: string | null;
    /** Model identifier assigned to the investigating agent, or null on failure. */
    model: string | null;
    /** Diagnostic message when agent launch or delivery failed. */
    error?: string;
};
