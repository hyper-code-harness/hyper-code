/** Result of pre-write deterministic validation from `ctx.fns.codeSafety.checkEdit(...)`. */
export type CheckEditResult = {
    /** True when no blocking violation was detected. */
    ok: boolean;
    /** True when any violation blocks the write (strictly `!ok`). */
    blocking: boolean;
    /** Candidate target path as passed by the caller. */
    path: string;
    /** Workspace-relative POSIX path, or null when the target escapes the workspace. */
    relativePath: string | null;
    /** Absolute workspace root used for containment and analysis. */
    workspace: string;
    /** All violations found across containment, syntax, Hyper rules, and Wingbox gate. */
    violations: Array<{
        source: "containment" | "syntax" | "hyper-rules" | "wingbox-gate";
        rule: string;
        severity: "error" | "warning";
        blocking: boolean;
        line: number;
        message: string;
        hint?: string;
    }>;
    /** Names of check stages executed for this candidate edit. */
    checksRun: string[];
};
