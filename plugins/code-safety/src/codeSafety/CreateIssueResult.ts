/** Result of creating or deduplicating a Hyper issue for a Wingbox gate finding. */
export type CreateIssueResult = {
    /** True when an issue was created or an existing matching open issue was reused. */
    ok: boolean;
    /** True when a new issue was created; false when an existing open issue matched or on failure. */
    created: boolean;
    /** Visible Hyper issue key (for example `"HYP-42"`), or null on failure. */
    issueId: string | null;
    /** Relative Hyper UI URL opening the issue, or null on failure. */
    issueHref: string | null;
    /** Normalized issue title (`[Wingbox <ruleId>] <file>:<line>`). */
    title: string;
    /** Diagnostic message when creation failed or the issues plugin is not mounted. */
    error?: string;
};
