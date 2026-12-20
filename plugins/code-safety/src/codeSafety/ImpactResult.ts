/** Result of running `ctx.fns.codeSafety.impact(...)` for a file or symbol target. */
export type ImpactResult = {
    /** True when impact or callers data was retrieved without fatal error. */
    ok: boolean;
    /** Original query target as supplied by the caller. */
    target: string;
    /** Normalized target queried against Wingbox (after dispatch-root stripping when matched). */
    normalizedTarget: string;
    /** Absolute workspace directory queried. */
    workspace: string;
    /** Blast-radius and caller hop depth requested. */
    depth: number;
    /** Configured dispatch roots from plugin settings. */
    dispatchRoots: string[];
    /** Whether `.wingbox/config.yaml` declares `dispatch_roots`. */
    dispatchRootsInConfig: boolean;
    /** Direct dependent files count (depth 1). */
    directCount: number;
    /** Total transitive dependent files count. */
    totalCount: number;
    /** Dependent files reported by `wingbox impact`. */
    impactedFiles: Array<{
        file: string;
        depth: number;
        via: string;
        through: string | null;
    }>;
    /** Call sites reported by `wingbox callers`. */
    callers: Array<{
        callerQualified: string;
        callerModule: string;
        callerFn: string;
        targetQualified: string;
        file: string;
        line: number;
        col: number;
        depth: number;
        via: string;
        snippet: string;
    }>;
    /** Candidate file suggestions when Wingbox reports no exact match. */
    suggestions: string[];
    /** Diagnostic message when Wingbox is unavailable, unindexed, or failed. */
    error?: string;
};
