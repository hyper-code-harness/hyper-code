/** Runtime status of the Wingbox integration and latest cached gate summary. */
export type Status = {
    /** Whether the codeSafety plugin is enabled via settings. */
    enabled: boolean;
    /** Whether pre-write agent code guarding and prompt guidance are enabled. */
    guardWrites: boolean;
    /** Whether a runnable Wingbox binary was resolved. */
    available: boolean;
    /** Resolved command argv prefix used to invoke Wingbox. */
    bin: string[];
    /** Display string for the resolved binary command, or null when missing. */
    binDisplay: string | null;
    /** Resolution source for the Wingbox command. */
    binSource: "setting" | "path" | "venv" | "none";
    /** Detected Wingbox version string (for example `"0.26.1"`), or null when unavailable. */
    version: string | null;
    /** Absolute workspace directory inspected. */
    workspace: string;
    /** Whether `.wingbox/config.yaml` exists in the workspace. */
    hasConfig: boolean;
    /** Whether `.wingbox/index.sexp` exists in the workspace. */
    hasGraph: boolean;
    /** Whether `.wingbox/map.html` exists inside the workspace `.wingbox/` directory. */
    hasMap?: boolean;
    /** Active fail-on severity threshold. */
    failOn: "error" | "warning";
    /** Configured dispatch roots parsed from settings. */
    dispatchRoots: string[];
    /** Most recent cached gate result for this workspace from `ctx.state.codeSafety`, or null. */
    lastGate: types.codeSafety.GateResult | null;
    /** Active in-flight scan snapshot for this workspace, or null when idle. */
    running?: types.codeSafety.RunningGate | null;
    /** Non-fatal diagnostic message when binary or graph is missing. */
    error?: string;
};
