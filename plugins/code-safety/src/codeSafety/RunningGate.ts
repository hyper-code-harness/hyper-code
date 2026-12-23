/** Live progress record for an in-flight Wingbox gate run in one workspace. */
export type RunningGate = {
    /** Resolved absolute workspace directory being scanned. */
    workspace: string;
    /** Whether the scan is diff-scoped or a full repository scan. */
    mode: "diff" | "full";
    /** Git base ref passed to `--diff`, or null for full/file-scoped runs. */
    base: string | null;
    /** Epoch timestamp (ms) when the scan started. */
    startedAt: number;
    /** Human-readable current stage (for example `"Indexing code graph..."` or `"Running Wingbox checks..."`). */
    stage: string;
    /** Tail of recent non-empty, non-JSON progress log lines from Wingbox stdout/stderr. */
    logs: string[];
};
