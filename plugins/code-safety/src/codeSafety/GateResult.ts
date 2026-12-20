/** One normalized finding emitted by `wingbox gate`. */
export type GateFinding = {
    ruleId: string;
    family: string;
    severity: "error" | "warning" | "info";
    file: string;
    line: number;
    endLine?: number;
    symbol?: string;
    message: string;
    hint?: string;
};

/** Result of running `ctx.fns.codeSafety.gate(...)` and cached in `ctx.state.codeSafety.lastGate`. */
export type GateResult = {
    /** True when the gate passed without blocking findings or execution errors. */
    ok: boolean;
    /** Overall outcome of the gate run. */
    status: "pass" | "warn" | "fail" | "unavailable" | "disabled" | "cancelled";
    /** Absolute workspace directory checked. */
    workspace: string;
    /** ISO-8601 timestamp when the run completed. */
    ranAt: string;
    /** Wall-clock duration in milliseconds. */
    elapsedMs: number;
    /** Severity threshold applied to determine failure. */
    failOn: "error" | "warning";
    /** Optional git base ref passed to `--diff`, or null. */
    base: string | null;
    /** Gate families executed by Wingbox. */
    checksRun: string[];
    /** Number of files evaluated by Wingbox. */
    checkedFiles: number;
    /** Aggregate finding counts by severity. */
    counts: {
        total: number;
        error: number;
        warning: number;
        info: number;
    };
    /** Finding count per Wingbox check family. */
    findingsByFamily: Record<string, number>;
    /** Individual findings reported by Wingbox. */
    findings: GateFinding[];
    /** Optional supplemental `wingbox quality` summary when requested. */
    quality: {
        complexityHotspots: number;
        duplicateBlocks: number;
        deadSymbols: number;
    } | null;
    /** Optional supplemental `wingbox dead` unused-export count when requested. */
    deadCount: number | null;
    /** Exit code returned by the Wingbox CLI, or null if it could not run. */
    exitCode: number | null;
    /** Diagnostic message when Wingbox is unavailable, unindexed, or failed. */
    error?: string;
};
